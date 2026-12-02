// src/main.rs
use clap::{Arg, ArgMatches, Command};
use image::ImageFormat;
use lofty::{read_from_path, TaggedFileExt};
use serde::Serialize;
use serde_json::json;
use std::f32::consts::PI;
use std::fs;
use std::path::{Path, PathBuf};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::default::{get_codecs, get_probe};

const FRAME_SIZE: usize = 2048;
const HOP: usize = 512;

#[derive(Serialize)]
struct Note {
    time: f32,
    col: usize,
}

#[derive(Serialize)]
struct Chart {
    title: String,
    difficulty: String,
    lanes: usize,
    source: String,
    meta: serde_json::Value,
    notes: Vec<Note>,
    cover: String,
}

#[derive(Clone, Copy)]
struct DifficultyConfig {
    name: &'static str,
    lanes: usize,
    sensitivity: f32,
    min_interval: f32,
    quant: usize,
}

struct Analysis {
    samples: Vec<f32>,
    sample_rate: usize,
    duration: f32,
    onset_sm: Vec<f32>,
    median: f32,
    beat_period: f32,
}

fn difficulty_presets() -> [DifficultyConfig; 4] {
    [
        DifficultyConfig {
            name: "easy",
            lanes: 4,
            sensitivity: 0.30,
            min_interval: 0.50,
            quant: 4,
        },
        DifficultyConfig {
            name: "normal",
            lanes: 4,
            sensitivity: 0.15,
            min_interval: 0.25,
            quant: 8,
        },
        DifficultyConfig {
            name: "hard",
            lanes: 4,
            sensitivity: 0.10,
            min_interval: 0.125,
            quant: 8,
        },
        DifficultyConfig {
            name: "expert",
            lanes: 5,
            sensitivity: 0.10,
            min_interval: 0.125,
            quant: 8,
        },
    ]
}

fn difficulty_by_name(name: &str) -> Option<DifficultyConfig> {
    let lower = name.to_ascii_lowercase();
    difficulty_presets()
        .into_iter()
        .find(|config| config.name == lower.as_str())
}

fn main() -> anyhow::Result<()> {
    let matches = Command::new("charter")
        .version("1.1")
        .about("Generates difficulty chart JSON for the VSRG game and extracts cover art")
        .arg(Arg::new("input").required(true).help("Input file or list"))
        .arg(
            Arg::new("output")
                .short('o')
                .long("output")
                .num_args(1)
                .help("Output file path, or base path when --all is used"),
        )
        .arg(
            Arg::new("od")
                .long("od")
                .action(clap::ArgAction::SetTrue)
                .help("Write to public/charts"),
        )
        .arg(
            Arg::new("batch")
                .short('f')
                .action(clap::ArgAction::SetTrue)
                .help("Batch mode: input is list"),
        )
        .arg(
            Arg::new("fd")
                .long("fd")
                .action(clap::ArgAction::SetTrue)
                .help("Batch mode: write to public/charts"),
        )
        .arg(
            Arg::new("difficulty")
                .long("difficulty")
                .num_args(1)
                .help("easy|normal|hard|expert (default normal)"),
        )
        .arg(
            Arg::new("all")
                .long("all")
                .action(clap::ArgAction::SetTrue)
                .help("Generate all four difficulties"),
        )
        .arg(
            Arg::new("sensitivity")
                .long("sensitivity")
                .num_args(1)
                .help("Override the sensitivity threshold"),
        )
        .arg(
            Arg::new("min_interval")
                .long("min-interval")
                .num_args(1)
                .help("Override the minimum note interval in seconds"),
        )
        .arg(
            Arg::new("quant")
                .long("quant")
                .num_args(1)
                .help("Override quantization subdivisions"),
        )
        .arg(
            Arg::new("col_mode")
                .long("col-mode")
                .num_args(1)
                .help("Column mode: energy|roundrobin (default energy)"),
        )
        .get_matches();

    let input = matches
        .get_one::<String>("input")
        .ok_or_else(|| anyhow::anyhow!("Missing input"))?;
    let out_opt = matches.get_one::<String>("output").map(|s| s.to_string());
    let od_flag = matches.get_flag("od");
    let batch_mode = matches.get_flag("batch") || matches.get_flag("fd");
    let use_default_dir = matches.get_flag("fd");
    let all = matches.get_flag("all");

    let mut configs = if all {
        difficulty_presets().to_vec()
    } else {
        let name = matches
            .get_one::<String>("difficulty")
            .map(|value| value.as_str())
            .unwrap_or("normal");
        vec![difficulty_by_name(name)
            .ok_or_else(|| anyhow::anyhow!("Unknown difficulty: {}", name))?]
    };

    if let Some(value) = parse_f32(&matches, "sensitivity") {
        for config in &mut configs {
            config.sensitivity = value;
        }
    }
    if let Some(value) = parse_f32(&matches, "min_interval") {
        for config in &mut configs {
            config.min_interval = value;
        }
    }
    if let Some(value) = parse_usize(&matches, "quant") {
        for config in &mut configs {
            config.quant = value;
        }
    }

    let col_mode = matches
        .get_one::<String>("col_mode")
        .map(|value| value.as_str())
        .unwrap_or("energy");

    if batch_mode {
        // Input is a .json or .txt list of files, or a directory.
        let p = Path::new(input);
        let mut lines: Vec<String> = Vec::new();
        if p.is_dir() {
            for entry in fs::read_dir(p)? {
                let e = entry?;
                let path = e.path();
                if path.is_file() {
                    if let Some(ext) = path.extension().and_then(|x| x.to_str()) {
                        if matches!(
                            ext.to_lowercase().as_str(),
                            "mp3" | "flac" | "wav" | "ogg" | "m4a"
                        ) {
                            lines.push(path.to_string_lossy().to_string());
                        }
                    }
                }
            }
        } else {
            let txt = fs::read_to_string(p)?;
            if p.extension().and_then(|e| e.to_str()) == Some("json") {
                let arr: Vec<String> = serde_json::from_str(&txt)?;
                lines = arr
                    .into_iter()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
            } else {
                lines = txt
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty() && !l.starts_with('#'))
                    .collect();
            }
        }

        if lines.is_empty() {
            eprintln!("No files to process");
            std::process::exit(2);
        }

        println!("Processing {} files...", lines.len());
        for (i, song) in lines.iter().enumerate() {
            println!("\n[{}/{}] {}", i + 1, lines.len(), song);
            let args_out = out_opt.clone();
            let use_od = use_default_dir || od_flag;
            process_one(song, args_out.as_deref(), use_od, &configs, col_mode)?;
        }
        println!("\nBatch complete.");
        return Ok(());
    }

    process_one(input, out_opt.as_deref(), od_flag, &configs, col_mode)?;
    Ok(())
}

fn parse_f32(matches: &ArgMatches, id: &str) -> Option<f32> {
    matches
        .get_one::<String>(id)
        .and_then(|value| value.parse::<f32>().ok())
}

fn parse_usize(matches: &ArgMatches, id: &str) -> Option<usize> {
    matches
        .get_one::<String>(id)
        .and_then(|value| value.parse::<usize>().ok())
}

fn process_one(
    input: &str,
    out_opt: Option<&str>,
    od_flag: bool,
    configs: &[DifficultyConfig],
    col_mode: &str,
) -> anyhow::Result<()> {
    let path = Path::new(input);
    if !path.exists() {
        anyhow::bail!("Input not found: {}", input);
    }

    let base_stem = path
        .file_stem()
        .ok_or_else(|| anyhow::anyhow!("Input has no file name: {}", input))?
        .to_string_lossy()
        .to_string();
    let all = configs.len() > 1;
    let cover_fname = format!("{}.png", base_stem);

    write_cover_art(path, &base_stem)?;
    let analysis = analyze_audio(path)?;

    for config in configs {
        let final_times = detect_times(&analysis, config);
        let notes = assign_columns(
            &final_times,
            config,
            &analysis.samples,
            analysis.sample_rate,
            col_mode,
        );
        let out_path = output_path(out_opt, od_flag, &base_stem, config.name, all);

        let chart = Chart {
            title: base_stem.clone(),
            difficulty: config.name.to_string(),
            lanes: config.lanes,
            source: "onset-quantized".to_string(),
            meta: json!({
                "sampleRate": analysis.sample_rate,
                "frameSize": FRAME_SIZE,
                "hop": HOP,
                "detectedOnsets": notes.len(),
                "beatPeriod": analysis.beat_period,
                "subdivision": config.quant,
                "sensitivity": config.sensitivity,
                "minInterval": config.min_interval,
                "lanes": config.lanes,
                "difficulty": config.name,
                "colMode": col_mode,
            }),
            notes,
            cover: cover_fname.clone(),
        };

        write_chart(&out_path, &chart)?;
    }

    Ok(())
}

fn write_cover_art(path: &Path, base_stem: &str) -> anyhow::Result<()> {
    let art_dir = PathBuf::from("public").join("art");
    let cover_path = art_dir.join(format!("{}.png", base_stem));

    if let Ok(tagged) = read_from_path(path) {
        if let Some(tag) = tagged.primary_tag() {
            if let Some(pic) = tag.pictures().first() {
                // lofty Picture exposes data() accessor.
                if let Ok(img) = image::load_from_memory(pic.data()) {
                    fs::create_dir_all(&art_dir)?;
                    img.save_with_format(&cover_path, ImageFormat::Png)?;
                    println!("  → Saved art: {}", cover_path.display());
                }
            }
        }
    }
    Ok(())
}

fn analyze_audio(path: &Path) -> anyhow::Result<Analysis> {
    let file = fs::File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let probed = get_probe().format(
        &Default::default(),
        mss,
        &FormatOptions::default(),
        &MetadataOptions::default(),
    )?;
    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| anyhow::anyhow!("No default track"))?;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(44100) as usize;
    let dec_opts = DecoderOptions { verify: false };
    let mut decoder = get_codecs().make(&track.codec_params, &dec_opts)?;

    let mut samples: Vec<f32> = Vec::new();
    while let Ok(packet) = format.next_packet() {
        let decoded = decoder.decode(&packet)?;
        let spec = *decoded.spec();
        let channels = spec.channels.count() as usize;
        let mut buf = SampleBuffer::<f32>::new(decoded.frames().try_into().unwrap(), spec);
        buf.copy_interleaved_ref(decoded);
        let frames = buf.len() / channels;
        let interleaved = buf.samples();

        if channels == 1 {
            samples.extend_from_slice(interleaved);
        } else {
            for frame in 0..frames {
                let mut sum = 0.0f32;
                for channel in 0..channels {
                    sum += interleaved[frame * channels + channel];
                }
                samples.push(sum / channels as f32);
            }
        }
    }

    let duration = samples.len() as f32 / sample_rate as f32;

    let mut rms: Vec<f32> = Vec::new();
    let mut pos = 0usize;
    while pos + FRAME_SIZE <= samples.len() {
        let mut sum = 0.0f32;
        for j in 0..FRAME_SIZE {
            let v = samples[pos + j];
            sum += v * v;
        }
        rms.push((sum / FRAME_SIZE as f32).sqrt());
        pos += HOP;
    }

    let mut onset = vec![0.0f32; rms.len()];
    for i in 1..rms.len() {
        let diff = rms[i] - rms[i - 1];
        onset[i] = if diff > 0.0 { diff } else { 0.0 };
    }

    let win = 3usize;
    let mut onset_sm = vec![0.0f32; onset.len()];
    for i in 0..onset.len() {
        let mut sum = 0.0f32;
        let mut count = 0usize;
        let start = i.saturating_sub(win);
        let end = (i + win).min(onset.len().saturating_sub(1));
        for j in start..=end {
            sum += onset[j];
            count += 1;
        }
        onset_sm[i] = sum / count as f32;
    }

    let mut sorted = onset_sm.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median = if sorted.is_empty() {
        0.0
    } else {
        sorted[sorted.len() / 2]
    };

    let beat_period = estimate_best_lag(&onset_sm, sample_rate, HOP)
        .map(|lag| (lag as f32 * HOP as f32) / sample_rate as f32)
        .unwrap_or(0.5);

    Ok(Analysis {
        samples,
        sample_rate,
        duration,
        onset_sm,
        median,
        beat_period,
    })
}

fn detect_times(analysis: &Analysis, config: &DifficultyConfig) -> Vec<f32> {
    let threshold = (analysis.median * config.sensitivity).max(1e-7);
    let sm = &analysis.onset_sm;
    let mut raw_frames: Vec<usize> = Vec::new();

    for i in 2..sm.len().saturating_sub(2) {
        let value = sm[i];
        if value > threshold && value > sm[i - 1] && value > sm[i + 1] {
            raw_frames.push(i);
        }
    }

    let peak_times: Vec<f32> = raw_frames
        .iter()
        .map(|&frame| frame as f32 * HOP as f32 / analysis.sample_rate as f32)
        .collect();
    let subdivision = config.quant.max(1) as f32;
    let sub_period = analysis.beat_period / subdivision;
    let grid_start = peak_times.first().map(|t| t.max(0.0)).unwrap_or(0.0);

    let mut quantized: Vec<f32> = peak_times
        .iter()
        .map(|&t| (((t - grid_start) / sub_period).round() * sub_period) + grid_start)
        .filter(|&t| t >= 0.0 && t <= analysis.duration)
        .collect();
    quantized.sort_by(|a, b| a.partial_cmp(b).unwrap());
    quantized.dedup_by(|a, b| (*a - *b).abs() < 0.001);

    let mut final_times: Vec<f32> = Vec::new();
    for t in quantized {
        if final_times
            .last()
            .map_or(true, |last| (t - *last) >= config.min_interval)
        {
            final_times.push(t);
        }
    }
    final_times
}

fn assign_columns(
    final_times: &[f32],
    config: &DifficultyConfig,
    samples: &[f32],
    sample_rate: usize,
    col_mode: &str,
) -> Vec<Note> {
    let sample_rate = sample_rate as f32;
    let eps = 1e-12f32;
    let lanes = config.lanes;
    let band_freqs: Vec<f32> = if lanes == 5 {
        vec![80.0, 250.0, 500.0, 1600.0, 3000.0]
    } else {
        vec![80.0, 500.0, 3000.0]
    };

    let mut band_sums = vec![eps; band_freqs.len()];
    if !final_times.is_empty() {
        for &t in final_times {
            let t = (t * 1000.0).round() / 1000.0;
            for (index, &freq) in band_freqs.iter().enumerate() {
                band_sums[index] += band_power(samples, sample_rate, freq, t);
            }
        }
        for sum in &mut band_sums {
            *sum /= final_times.len() as f32;
        }
    }

    let mut notes = Vec::with_capacity(final_times.len());
    let mut round_robin = 0usize;
    let mut counts = vec![0.0f32; lanes];
    let decay_tau = 12.0f32;
    let penalty_power = 1.08f32;
    let mut last_decay_time = 0.0f32;

    for &t in final_times {
        let dt = (t - last_decay_time).max(0.0);
        if dt > 0.0 {
            let factor = (-dt / decay_tau).exp();
            for count in &mut counts {
                *count *= factor;
            }
            last_decay_time = t;
        }

        let mut col_choice = round_robin % lanes;
        if col_mode == "energy" {
            let raw_scores: Vec<f32> = if lanes == 5 {
                band_freqs
                    .iter()
                    .enumerate()
                    .map(|(index, &freq)| {
                        let energy = band_power(samples, sample_rate, freq, t);
                        (energy / (band_sums[index] + eps)).sqrt() + eps
                    })
                    .collect()
            } else {
                let low = band_power(samples, sample_rate, 80.0, t) / (band_sums[0] + eps);
                let mid = band_power(samples, sample_rate, 500.0, t) / (band_sums[1] + eps);
                let high = band_power(samples, sample_rate, 3000.0, t) / (band_sums[2] + eps);

                let low_c = (low + eps).sqrt();
                let mid_c = (mid + eps).sqrt();
                let high_c = (high + eps).sqrt();

                // Split the mid band into two columns using the sign of the sample at the center.
                let center_idx = ((t * sample_rate).round() as usize)
                    .min(samples.len().saturating_sub(1));
                let value = samples.get(center_idx).copied().unwrap_or(0.0);
                let mid_left_ratio = if value >= 0.0 { 0.6 } else { 0.4 };
                let mid_right_ratio = 1.0 - mid_left_ratio;

                vec![
                    low_c + eps,
                    mid_c * mid_left_ratio + eps,
                    mid_c * mid_right_ratio + eps,
                    high_c + eps,
                ]
            };

            let penalties: Vec<f32> = counts
                .iter()
                .map(|count| (count + 1.0).powf(penalty_power))
                .collect();
            let mut adjusted: Vec<f32> = raw_scores
                .iter()
                .zip(penalties.iter())
                .map(|(score, penalty)| score / penalty)
                .collect();

            let total_recent: f32 = counts.iter().sum();
            if total_recent > 6.0 && counts[0] / (total_recent + 1e-9) > 0.45 {
                adjusted[0] *= 0.35;
            }

            let mut best = 0usize;
            let mut best_value = adjusted[0] / (counts[0] + 1.0);
            for index in 1..lanes {
                let score = adjusted[index] / (counts[index] + 1.0);
                if score > best_value {
                    best = index;
                    best_value = score;
                }
            }
            col_choice = best;
            counts[col_choice] += 1.0;
        } else {
            counts[col_choice] += 1.0;
        }

        notes.push(Note {
            time: (t * 1000.0).round() / 1000.0,
            col: col_choice,
        });
        round_robin += 1;
    }

    notes
}

fn band_power(samples: &[f32], sample_rate: f32, freq: f32, t: f32) -> f32 {
    let center = (t * sample_rate).round() as usize;
    let start = center.saturating_sub(FRAME_SIZE / 2);
    let end = (start + FRAME_SIZE).min(samples.len());
    if end <= start {
        return 0.0;
    }

    let k = ((0.5 + (FRAME_SIZE as f32 * freq) / sample_rate).round()) as f32;
    let k = k.max(1.0) as usize;
    let omega = (2.0 * PI * k as f32) / FRAME_SIZE as f32;
    let coeff = 2.0 * omega.cos();
    let mut s1 = 0.0f32;
    let mut s2 = 0.0f32;

    for n in 0..(end - start) {
        let x = samples[start + n];
        let s0 = x + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
    }

    let power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    if power > 0.0 {
        power
    } else {
        0.0
    }
}

fn output_path(
    out_opt: Option<&str>,
    od_flag: bool,
    base_stem: &str,
    difficulty: &str,
    all: bool,
) -> PathBuf {
    if let Some(output) = out_opt {
        let path = PathBuf::from(output);
        if all {
            suffixed_path(&path, difficulty)
        } else {
            path
        }
    } else {
        let dir = if od_flag {
            PathBuf::from("public").join("charts")
        } else {
            PathBuf::from(".")
        };
        dir.join(format!("{}-{}.json", base_stem, difficulty))
    }
}

fn suffixed_path(path: &Path, difficulty: &str) -> PathBuf {
    let parent = path.parent().unwrap_or_else(|| Path::new(""));
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("chart");
    parent.join(format!("{}-{}.json", stem, difficulty))
}

fn write_chart(path: &Path, chart: &Chart) -> anyhow::Result<()> {
    fs::create_dir_all(path.parent().unwrap_or_else(|| Path::new(".")))?;
    fs::write(path, serde_json::to_string_pretty(chart)?)?;
    println!("Wrote chart -> {}", path.display());
    Ok(())
}

/// Estimate best lag (in frames) using simple auto-correlation on onset-smoothed array.
fn estimate_best_lag(arr: &[f32], sample_rate: usize, hop: usize) -> Option<usize> {
    if arr.len() < 10 {
        return None;
    }
    let min_bpm = 60.0f32;
    let max_bpm = 200.0f32;
    let min_lag = ((60.0 / max_bpm) * sample_rate as f32 / hop as f32)
        .floor()
        .max(1.0) as usize;
    let max_lag = ((60.0 / min_bpm) * sample_rate as f32 / hop as f32)
        .ceil()
        .min((arr.len() - 1) as f32) as usize;
    let mut best_lag = None;
    let mut best_value = f32::NEG_INFINITY;
    for lag in min_lag..=max_lag {
        let mut sum = 0.0f32;
        for i in 0..arr.len() - lag {
            sum += arr[i] * arr[i + lag];
        }
        if sum > best_value {
            best_value = sum;
            best_lag = Some(lag);
        }
    }
    best_lag
}
