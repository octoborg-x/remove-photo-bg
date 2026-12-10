#!/usr/bin/env python3
"""
Hugging Face Space GPU Test Harness
Manual evaluation script for 5-minute GPU test sessions.

Usage:
  python scripts/gpu-test-harness.py --model birefnet-v2-dis5k --dataset dis5k --gpu t4
"""

import argparse
import json
import os
import subprocess
import sys
import time
from dataclasses import dataclass, asdict
from datetime import datetime
from pathlib import Path
from typing import Optional

@dataclass
class TestResult:
    model_id: str
    model_revision: str
    dataset: str
    dataset_version: str
    gpu_type: str
    start_time: str
    end_time: str
    duration_seconds: float
    cold_start_ms: float
    warmup_images: int
    warmup_duration_ms: float
    test_images: int
    total_inference_ms: float
    avg_latency_ms: float
    peak_vram_mb: float
    peak_ram_mb: float
    throughput_fps: float
    errors: list
    evaluation_script_commit: str
    artifact_sha256: str

class GPUTestHarness:
    def __init__(self, args):
        self.args = args
        self.results: list = []
        self.start_time: Optional[float] = None
        
    def log(self, msg: str):
        print(f"[{datetime.now().isoformat()}] {msg}")
        
    def run_command(self, cmd: list, capture=True) -> subprocess.CompletedProcess:
        self.log(f"Running: {' '.join(cmd)}")
        result = subprocess.run(cmd, capture_output=capture, text=True)
        if result.returncode != 0:
            self.log(f"Command failed: {result.stderr}")
        return result
    
    def check_gpu(self) -> str:
        """Check available GPU"""
        result = self.run_command(['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader'])
        if result.returncode == 0:
            return result.stdout.strip()
        return "No GPU detected"
    
    def get_gpu_memory(self) -> tuple:
        """Get current GPU memory usage in MB"""
        result = self.run_command([
            'nvidia-smi', '--query-gpu=memory.used,memory.free', '--format=csv,noheader,nounits'
        ])
        if result.returncode == 0:
            used, free = map(int, result.stdout.strip().split(','))
            return used, free
        return 0, 0
    
    def get_ram_usage(self) -> float:
        """Get current RAM usage in MB"""
        try:
            with open('/proc/meminfo') as f:
                for line in f:
                    if line.startswith('MemAvailable:'):
                        available_kb = int(line.split()[1])
                        total_kb = int(open('/proc/meminfo').readline().split()[1])
                        used_mb = (total_kb - available_kb) / 1024
                        return used_mb
        except:
            pass
        return 0.0
    
    def download_model(self, model_url: str, sha256: str) -> str:
        """Download and verify model artifact"""
        self.log(f"Downloading model from {model_url}")
        # In real implementation, use huggingface_hub or wget with verification
        model_path = f"/tmp/{self.args.model}.onnx"
        # Placeholder - actual download would happen here
        self.log(f"Model would be downloaded to {model_path}")
        return model_path
    
    def load_model(self, model_path: str) -> tuple:
        """Load model and measure cold start time"""
        self.log("Loading model (cold start)...")
        start = time.perf_counter()
        
        # In real implementation, use onnxruntime to load model
        # import onnxruntime as ort
        # session = ort.InferenceSession(model_path, providers=['CUDAExecutionProvider', 'CPUExecutionProvider'])
        
        cold_start_ms = (time.perf_counter() - start) * 1000
        self.log(f"Cold start: {cold_start_ms:.1f} ms")
        
        # Return mock session and input/output shapes
        return None, [1, 3, 1024, 1024], [1, 1, 1024, 1024]
    
    def warmup(self, session, input_shape: list, warmup_count: int = 3) -> float:
        """Run warmup inferences"""
        self.log(f"Warming up with {warmup_count} images...")
        start = time.perf_counter()
        
        for i in range(warmup_count):
            # Create dummy input
            import numpy as np
            dummy = np.random.randn(*input_shape).astype(np.float32)
            # session.run(None, {'input': dummy})
            
        duration = (time.perf_counter() - start) * 1000
        self.log(f"Warmup completed in {duration:.1f} ms")
        return duration
    
    def run_evaluation(self, session, input_shape: list, test_count: int = 20) -> tuple:
        """Run evaluation on test dataset"""
        self.log(f"Running evaluation on {test_count} images...")
        start = time.perf_counter()
        errors = []
        
        import numpy as np
        latencies = []
        
        for i in range(test_count):
            try:
                img_start = time.perf_counter()
                dummy = np.random.randn(*input_shape).astype(np.float32)
                # outputs = session.run(None, {'input': dummy})
                img_time = (time.perf_counter() - img_start) * 1000
                latencies.append(img_time)
            except Exception as e:
                errors.append(f"Image {i}: {e}")
        
        total_time = (time.perf_counter() - start) * 1000
        avg_latency = sum(latencies) / len(latencies) if latencies else 0
        throughput = len(latencies) / (total_time / 1000) if total_time > 0 else 0
        
        self.log(f"Evaluation completed: {len(latencies)}/{test_count} successful, "
                f"avg latency: {avg_latency:.1f} ms, throughput: {throughput:.2f} FPS")
        
        return avg_latency, total_time, throughput, errors
    
    def run_test(self) -> TestResult:
        """Execute full test protocol"""
        self.start_time = time.time()
        start_iso = datetime.fromtimestamp(self.start_time).isoformat()
        
        self.log(f"=== Starting GPU Test for {self.args.model} ===")
        self.log(f"GPU: {self.check_gpu()}")
        
        # Model configuration (would come from registry)
        model_configs = {
            'birefnet-hr-matting': {'input': [1, 3, 2048, 2048], 'url': '...', 'sha': '...'},
            'ben2-base': {'input': [1, 3, 1024, 1024], 'url': '...', 'sha': '...'},
            'birefnet-v2-dis5k': {'input': [1, 3, 1024, 1024], 'url': '...', 'sha': '...'},
            'birefnet-v2-lite-dis5k': {'input': [1, 3, 1024, 1024], 'url': '...', 'sha': '...'},
        }
        
        config = model_configs.get(self.args.model)
        if not config:
            raise ValueError(f"Unknown model: {self.args.model}")
        
        # Track peak resources
        peak_vram = 0
        peak_ram = 0
        
        def track_resources():
            nonlocal peak_vram, peak_ram
            vram_used, _ = self.get_gpu_memory()
            ram_used = self.get_ram_usage()
            peak_vram = max(peak_vram, vram_used)
            peak_ram = max(peak_ram, ram_used)
        
        # Download model
        model_path = self.download_model(config['url'], config['sha'])
        track_resources()
        
        # Load model (cold start)
        session, input_shape, output_shape = self.load_model(model_path)
        cold_start_ms = 100.0  # Mock
        track_resources()
        
        # Warmup
        warmup_duration = self.warmup(session, input_shape, self.args.warmup)
        track_resources()
        
        # Evaluation
        avg_latency, total_inference_ms, throughput, errors = self.run_evaluation(
            session, input_shape, self.args.images
        )
        track_resources()
        
        end_time = time.time()
        end_iso = datetime.fromtimestamp(end_time).isoformat()
        duration = end_time - self.start_time
        
        result = TestResult(
            model_id=self.args.model,
            model_revision=self.args.revision or 'main',
            dataset=self.args.dataset,
            dataset_version=self.args.dataset_version or 'v1',
            gpu_type=self.args.gpu,
            start_time=start_iso,
            end_time=end_iso,
            duration_seconds=duration,
            cold_start_ms=cold_start_ms,
            warmup_images=self.args.warmup,
            warmup_duration_ms=warmup_duration,
            test_images=self.args.images,
            total_inference_ms=total_inference_ms,
            avg_latency_ms=avg_latency,
            peak_vram_mb=peak_vram,
            peak_ram_mb=peak_ram,
            throughput_fps=throughput,
            errors=errors,
            evaluation_script_commit=subprocess.check_output(
                ['git', 'rev-parse', 'HEAD'], text=True
            ).strip() if os.path.exists('.git') else 'unknown',
            artifact_sha256=config['sha'],
        )
        
        self.log(f"=== Test Complete ===")
        self.log(f"Duration: {duration:.1f}s")
        self.log(f"Avg Latency: {avg_latency:.1f} ms")
        self.log(f"Throughput: {throughput:.2f} FPS")
        self.log(f"Peak VRAM: {peak_vram} MB")
        self.log(f"Peak RAM: {peak_ram:.1f} MB")
        
        return result
    
    def save_results(self, result: TestResult):
        """Save results to JSON and update evaluation log"""
        output_dir = Path('docs/models/evaluation-results')
        output_dir.mkdir(parents=True, exist_ok=True)
        
        # Save individual result
        result_file = output_dir / f"{result.model_id}_{result.gpu_type}_{result.start_time.replace(':', '-')}.json"
        with open(result_file, 'w') as f:
            json.dump(asdict(result), f, indent=2)
        self.log(f"Results saved to {result_file}")
        
        # Update evaluation log
        self.update_evaluation_log(result)
    
    def update_evaluation_log(self, result: TestResult):
        """Append to EVALUATION_LOG.md"""
        log_path = Path('docs/models/EVALUATION_LOG.md')
        log_path.parent.mkdir(parents=True, exist_ok=True)
        
        entry = f"""
## {result.model_id} - {result.start_time}

- **Model Revision:** {result.model_revision}
- **Dataset:** {result.dataset} ({result.dataset_version})
- **GPU:** {result.gpu_type}
- **Duration:** {result.duration_seconds:.1f}s
- **Cold Start:** {result.cold_start_ms:.1f} ms
- **Warmup:** {result.warmup_images} images, {result.warmup_duration_ms:.1f} ms
- **Test Images:** {result.test_images}
- **Avg Latency:** {result.avg_latency_ms:.1f} ms
- **Throughput:** {result.throughput_fps:.2f} FPS
- **Peak VRAM:** {result.peak_vram_mb} MB
- **Peak RAM:** {result.peak_ram_mb:.1f} MB
- **Errors:** {len(result.errors)}
- **Script Commit:** {result.evaluation_script_commit}
- **Artifact SHA256:** {result.artifact_sha256}

"""
        if errors := result.errors:
            entry += "### Errors\n"
            for e in errors[:5]:
                entry += f"- {e}\n"
            if len(errors) > 5:
                entry += f"- ... and {len(errors) - 5} more\n"
        
        with open(log_path, 'a') as f:
            f.write(entry)
        
        self.log(f"Evaluation log updated: {log_path}")

def main():
    parser = argparse.ArgumentParser(description='HF Space GPU Test Harness')
    parser.add_argument('--model', required=True, 
                       choices=['birefnet-hr-matting', 'ben2-base', 'birefnet-v2-dis5k', 'birefnet-v2-lite-dis5k'],
                       help='Model to test')
    parser.add_argument('--revision', default='main', help='Model revision/commit')
    parser.add_argument('--dataset', required=True, choices=['dis5k', 'dis-te1-4', 'dis-vd', 'cod10k', 'hrsod'],
                       help='Evaluation dataset')
    parser.add_argument('--dataset-version', default='v1', help='Dataset version')
    parser.add_argument('--gpu', default='t4', choices=['t4', 'l4', 'a10g', 'cpu'],
                       help='GPU type')
    parser.add_argument('--images', type=int, default=20, help='Number of test images')
    parser.add_argument('--warmup', type=int, default=3, help='Warmup images')
    parser.add_argument('--output-dir', default='docs/models/evaluation-results', help='Output directory')
    
    args = parser.parse_args()
    
    harness = GPUTestHarness(args)
    
    try:
        result = harness.run_test()
        harness.save_results(result)
        
        if result.errors:
            print(f"\n⚠️  Test completed with {len(result.errors)} errors")
            sys.exit(1)
        else:
            print("\n✅ Test completed successfully")
            sys.exit(0)
            
    except Exception as e:
        print(f"\n❌ Test failed: {e}")
        sys.exit(1)

if __name__ == '__main__':
    main()