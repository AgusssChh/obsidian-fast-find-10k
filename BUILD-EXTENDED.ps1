$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Run([scriptblock]$Command) { & $Command; if ($LASTEXITCODE -ne 0) { throw "Command failed: $Command" } }
Run { rustup target add wasm32-unknown-unknown }
Run { cargo install wasm-bindgen-cli --version 0.2.128 --locked }
if (-not $env:FF10K_PERF_SLACK) { $env:FF10K_PERF_SLACK = "3" }
if (Test-Path (Join-Path $PSScriptRoot 'fixtures/vault')) {
    Run { cargo test --workspace -- --test-threads=1 }
} else {
    Write-Warning 'fixtures/vault is absent; skipping golden_core integration tests.'
    Run { cargo test --workspace -- --test-threads=1 --skip golden_core }
}
Run { cargo build -p ff10k-wasm --release --target wasm32-unknown-unknown }
Run { wasm-bindgen --target web --out-dir crates/ff10k-wasm/pkg target/wasm32-unknown-unknown/release/ff10k_wasm.wasm }
Run { node scripts/smoke-wasm.mjs }
Push-Location plugin
try { Run { npm ci }; Run { npm run build }; Run { npm test } } finally { Pop-Location }
Write-Host 'Build and tests completed. Install the four files in plugin/dist into a TEST vault first.'
