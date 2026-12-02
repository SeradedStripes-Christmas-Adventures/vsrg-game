// src/main.rs
use clap::{Arg, Command};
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

#[derive(Serialize)]
struct Note {
    time: f32,
    col: usize,
}

#[derive(Serialize)]
struct Chart {
    title: String,
    source: String,
    meta: serde_json::Value,
    notes: Vec<Note>,
    cover: String,
}

fn main() -> anyhow::Result<()> {
    let matches = Command::new("charter")
        .version("1.0")
        .about("Generates chart JSON for the VSRG game and extracts cover art")
        .arg(Arg::new("input").required(true).help("Input file or list"))
        .arg(
            Arg::new("output")
                .short('o')
                .long("output")
                .num_args(1)
                .help("Output file path"),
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
            Arg::new("sensitivity")
                .long("sensitivity")
                .num_args(1)
                .help("Sensitivity (default 0.15)"),
        )
        .arg(
            Arg::new("min_interval")
                .long("min-interval")
                .num_args(1)
                .help("Min interval seconds (default 0.25)"),
        )
        .arg(
            Arg::new("quant")
                .long("quant")
                .num_args(1)
                .help("Quantization (default 8)"),
        )
        .arg(
            Arg::new("col_mode")
                .long("col-mode")
                .num_args(1)
                .help("col mode: energy|roundrobin (default energy)"),
        )
        .get_matches();

    let input = matches.get_one::<String>("input").unwrap();
    let out_opt = matches.get_one::<String>("output").map(|s| s.to_string());
    let od_flag = matches.get_flag("od");
    let batch_mode = matches.get_flag("batch") || matches.get_flag("fd");
    let use_default_dir = matches.get_flag("fd");

    let sensitivity = matches
        .get_one::<String>("sensitivity")
        .and_then(|s| s.parse::<f32>().ok())
        .unwrap_or(0.15);

    let min_interval = matches
        .get_one::<String>("min_interval")
        .and_then(|s| s.parse::<f32>().ok())
        .unwrap_or(0.25);

    let quant = matches
        .get_one::<String>("quant")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(8);

    let col_mode = matches
        .get_one::<String>("col_mode")
        .map(|s| s.as_str())
        .unwrap_or("energy");

    if batch_mode {
        // input is a .json or .txt list of files OR a directory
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
            // for default dir forcing similar to JS behavior:
            let use_od = use_default_dir || od_flag;
            process_one(
                &song,
                args_out.as_deref(),
                use_od,
                sensitivity,
                min_interval,
                quant,
                col_mode,
            )?;
        }
        println!("\nBatch complete.");
        return Ok(());
    }

    // single file
    process_one(
        input,
        out_opt.as_deref(),
        od_flag,
        sensitivity,
        min_interval,
        quant,
        col_mode,
    )?;

    Ok(())
}

fn process_one(
    input: &str,
    out_opt: Option<&str>,
    od_flag: bool,
    sensitivity: f32,
    min_interval: f32,
    quant: usize,
    col_mode: &str,
) -> anyhow::Result<()> {
    let path = Path::new(input);
    if !path.exists() {
        anyhow::bail!("Input not found: {}", input);
    }

    // Output paths are relative to the game directory, matching the song pipeline.
    let base_stem = path
        .file_stem()
        .ok_or_else(|| anyhow::anyhow!("Input has no file name: {}", input))?
        .to_string_lossy()
        .to_string();
    let out_path = if let Some(o) = out_opt {
        PathBuf::from(o)
    } else if od_flag {
        PathBuf::from("public")
            .join("charts")
            .join(format!("{}.json", base_stem))
    } else {
        PathBuf::from(format!("{}.json", base_stem))
    };

    // cover art output filename (song file name).png
    let art_dir = PathBuf::from("public").join("art");
    let cover_fname = format!("{}.png", base_stem);
    let cover_path = art_dir.join(&cover_fname);

    // extract cover art (if present), save to cover_path
    if let Ok(tagged) = read_from_path(path) {
        if let Some(tag) = tagged.primary_tag() {
            if let Some(pic) = tag.pictures().first() {
                // lofty Picture exposes data() accessor
                if let Ok(img) = image::load_from_memory(pic.data()) {
                    fs::create_dir_all(&art_dir)?;
                    img.save_with_format(&cover_path, ImageFormat::Png)?;
                    println!("  → Saved art: {}", cover_path.display());
                }
            }
        }
    }

    // --- Decode audio fully into mono samples f32 ---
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
    //let channels = track.codec_params.channels.map(|c| c.count()).unwrap_or(1) as usize;
    let dec_opts = DecoderOptions { verify: false };
    let mut decoder = get_codecs().make(&track.codec_params, &dec_opts)?;

    // gather frames and downmix to mono
    let mut samples_mono: Vec<f32> = Vec::new();
    while let Ok(packet) = format.next_packet() {
        let decoded = decoder.decode(&packet)?;

        // Extract info before moving `decoded`
        let spec = *decoded.spec();
        let spec_channels = spec.channels.count() as usize;

        // Create buffer and copy samples
        let mut buf = SampleBuffer::<f32>::new(decoded.frames().try_into().unwrap(), spec);
        buf.copy_interleaved_ref(decoded);

        // Use `spec_channels` instead of decoding again later
        let frames = buf.len() / spec_channels;

        let samples = buf.samples();
        // samples are interleaved per frame: [f0c0, f0c1, f1c0, f1c1, ...] if channels>1
        if spec_channels == 1 {
            samples_mono.extend_from_slice(samples);
        } else {
            for f in 0..frames {
                let mut sum = 0.0f32;
                for c in 0..spec_channels {
                    sum += samples[f * spec_channels + c];
                }
                samples_mono.push(sum / spec_channels as f32);
            }
        }
    }

    let duration_sec = samples_mono.len() as f32 / sample_rate as f32;

    // ---------- Parameters ----------
    let frame_size = 2048usize;
    let hop = 512usize;

    // ---------- RMS Envelope ----------
    let mut rms: Vec<f32> = Vec::new();
    let mut pos = 0usize;
    while pos + frame_size <= samples_mono.len() {
        let mut sum = 0.0f32;
        for j in 0..frame_size {
            let v = samples_mono[pos + j];
            sum += v * v;
        }
        rms.push((sum / frame_size as f32).sqrt());
        pos += hop;
    }

    // ---------- Onset Detection ----------
    let mut onset = vec![0.0f32; rms.len()];
    for i in 1..rms.len() {
        let diff = rms[i] - rms[i - 1];
        onset[i] = if diff > 0.0 { diff } else { 0.0 };
    }

    // smooth (win = 3)
    let win = 3usize;
    let mut onset_sm = vec![0.0f32; onset.len()];
    for i in 0..onset.len() {
        let mut s = 0.0f32;
        let mut c = 0usize;
        let start = if i < win { 0 } else { i - win };
        let end = (i + win).min(onset.len() - 1);
        for j in start..=end {
            s += onset[j];
            c += 1;
        }
        onset_sm[i] = s / c as f32;
    }

    // threshold = max(1e-7, median * sensitivity)
    let mut sorted = onset_sm.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let med = if sorted.is_empty() {
        0.0
    } else {
        sorted[sorted.len() / 2]
    };
    let thr = (med * sensitivity).max(1e-7);

    // raw peaks: local maxima above threshold
    let mut raw_frames: Vec<usize> = Vec::new();
    for i in 2..(onset_sm.len().saturating_sub(2)) {
        let v = onset_sm[i];
        if v > thr && v > onset_sm[i - 1] && v > onset_sm[i + 1] {
            raw_frames.push(i);
        }
    }

    // ---------- Tempo estimation (autocorrelation-like) ----------
    let best_lag_opt = estimate_best_lag(&onset_sm, sample_rate, hop);
    let beat_period = best_lag_opt
        .map(|lag| (lag as f32 * hop as f32) / sample_rate as f32)
        .unwrap_or(0.5);

    // ---------- Quantization ----------
    let peak_times: Vec<f32> = raw_frames
        .iter()
        .map(|&fr| fr as f32 * hop as f32 / sample_rate as f32)
        .collect();
    let subdivision = quant.max(1) as f32;
    let sub_period = beat_period / subdivision;
    let grid_start = if !peak_times.is_empty() {
        peak_times[0].max(0.0)
    } else {
        0.0
    };

    let mut quantized: Vec<f32> = peak_times
        .iter()
        .map(|&t| (((t - grid_start) / sub_period).round() * sub_period) + grid_start)
        .filter(|&t| t >= 0.0 && t <= duration_sec)
        .collect();

    quantized.sort_by(|a, b| a.partial_cmp(b).unwrap());
    // unique within 1ms resolution
    quantized.dedup_by(|a, b| (*a - *b).abs() < 0.001);

    // apply minInterval
    let mut final_times: Vec<f32> = Vec::new();
    for t in quantized.into_iter() {
        if final_times.is_empty() || (t - final_times[final_times.len() - 1]) >= min_interval {
            final_times.push(t);
        }
    }

    // ---------- Band energy function (IIR-like per frequency used in your JS) ----------
    // returns [low, mid, high]
    let frame_size_usize = frame_size;
    let samples_ref = &samples_mono;
    let sr = sample_rate as f32;
    let band_freqs = [80.0f32, 500.0f32, 3000.0f32];

    let band_energy_at_time = |t: f32| -> [f32; 3] {
        let center = (t * sr).round() as usize;
        let start = center.saturating_sub(frame_size_usize / 2);
        let end = (start + frame_size_usize).min(samples_ref.len());
        let mut energies = [0f32; 3];

        for (fi, &f) in band_freqs.iter().enumerate() {
            let k = ((0.5 + (frame_size_usize as f32 * f) / sr).round()) as f32;
            let k = k.max(1.0) as usize;
            let omega = (2.0 * PI * k as f32) / frame_size_usize as f32;
            let coeff = 2.0 * omega.cos();
            //let mut s0 = 0.0f32;
            let mut s1 = 0.0f32;
            let mut s2 = 0.0f32;
            for n in 0..(end - start) {
                let x = samples_ref[start + n];
                let s0 = x + coeff * s1 - s2;
                s2 = s1;
                s1 = s0;
            }
            let power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
            energies[fi] = if power > 0.0 { power } else { 0.0 };
        }
        energies
    };

    // Precompute band averages over candidate times for normalization
    let eps = 1e-12f32;
    let mut band_sums = [eps, eps, eps];
    if !final_times.is_empty() {
        for &t in &final_times {
            let e = band_energy_at_time((t * 1000.0).round() / 1000.0);
            band_sums[0] += e[0];
            band_sums[1] += e[1];
            band_sums[2] += e[2];
        }
        band_sums = [
            band_sums[0] / final_times.len() as f32,
            band_sums[1] / final_times.len() as f32,
            band_sums[2] / final_times.len() as f32,
        ];
    }

    // ---------- Column assignment ----------
    let mut notes: Vec<Note> = Vec::new();
    let mut rr = 0usize;
    let mut counts = vec![0.0f32; 4];
    let decay_tau = 12.0f32;
    let penalty_power = 1.08f32;
    let mut last_decay_time = 0.0f32;

    for &t in &final_times {
        // decay counts
        let dt = (t - last_decay_time).max(0.0);
        if dt > 0.0 {
            let factor = (-dt / decay_tau).exp();
            for c in counts.iter_mut() {
                *c *= factor;
            }
            last_decay_time = t;
        }

        let mut col_choice = rr % 4;
        if col_mode == "energy" {
            let e = band_energy_at_time(t);
            let low_e = e[0] / (band_sums[0] + eps);
            let mid_e = e[1] / (band_sums[1] + eps);
            let high_e = e[2] / (band_sums[2] + eps);

            let low_c = (low_e + eps).sqrt();
            let mid_c = (mid_e + eps).sqrt();
            let high_c = (high_e + eps).sqrt();

            // split mid into two columns (left/right) as in JS using sign of sample at center
            let center_idx = ((t * sr).round() as usize).min(samples_ref.len().saturating_sub(1));
            let val = samples_ref[center_idx];
            let mid_left_ratio = if val >= 0.0 { 0.6 } else { 0.4 };
            let mid_right_ratio = 1.0 - mid_left_ratio;

            let raw_scores = vec![
                low_c + eps,
                mid_c * (mid_left_ratio as f32) + eps,
                mid_c * (mid_right_ratio as f32) + eps,
                high_c + eps,
            ];

            let penalties: Vec<f32> = counts
                .iter()
                .map(|c| (c + 1.0).powf(penalty_power))
                .collect();
            let mut adjusted: Vec<f32> = raw_scores
                .iter()
                .zip(penalties.iter())
                .map(|(s, p)| s / p)
                .collect();

            let total_recent: f32 = counts.iter().sum();
            if total_recent > 6.0 && counts[0] / (total_recent + 1e-9) > 0.45 {
                adjusted[0] *= 0.35;
            }

            let mut best = 0usize;
            let mut best_v = adjusted[0] / (counts[0] + 1.0);
            for k in 1..4 {
                let score = adjusted[k] / (counts[k] + 1.0);
                if score > best_v {
                    best = k;
                    best_v = score;
                }
            }
            col_choice = best;
            counts[col_choice] += 1.0;
        } else {
            // roundrobin
            counts[col_choice] += 1.0;
        }

        notes.push(Note {
            time: ((t * 1000.0).round() / 1000.0),
            col: col_choice,
        });
        rr += 1;
    }

    // Build chart JSON exactly like your JS
    let chart = Chart {
        title: base_stem.clone(),
        source: "onset-quantized".to_string(),
        meta: json!({
            "sampleRate": sample_rate,
            "frameSize": frame_size,
            "hop": hop,
            "detectedOnsets": notes.len(),
            "beatPeriod": beat_period,
            "subdivision": quant,
            "sensitivity": sensitivity,
            "minInterval": min_interval,
            "colMode": col_mode,
        }),
        notes,
        cover: cover_fname,
    };

    // write file
    if let Some(dir) = out_opt {
        let outp = Path::new(dir);
        fs::create_dir_all(outp.parent().unwrap_or_else(|| Path::new(".")))?;
        fs::write(outp, serde_json::to_string_pretty(&chart)?)?;
        println!("Wrote chart -> {}", outp.display());
    } else {
        fs::create_dir_all(out_path.parent().unwrap_or_else(|| Path::new(".")))?;
        fs::write(&out_path, serde_json::to_string_pretty(&chart)?)?;
        println!("Wrote chart -> {}", out_path.display());
    }

    Ok(())
}

/// Estimate best lag (in frames) using simple auto-correlation on onset-smoothed array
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
    let mut best_val = f32::NEG_INFINITY;
    for lag in min_lag..=max_lag {
        let mut s = 0.0f32;
        for i in 0..arr.len() - lag {
            s += arr[i] * arr[i + lag];
        }
        if s > best_val {
            best_val = s;
            best_lag = Some(lag);
        }
    }
    best_lag
}
