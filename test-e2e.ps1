# Checks a running site (npm run dev). Add -Trade to also run one REAL testnet trade.
#   .\test-e2e.ps1
#   $env:ADMIN_TOKEN = "..." ; .\test-e2e.ps1 -Trade
param([switch]$Trade, [string]$BaseUrl = "http://localhost:3000", [string]$Strategy = "Swap 0.002 ETH to USDC if the price is stable")

$script:failed = 0
function Check($name, [scriptblock]$test) {
    try { & $test; Write-Host "[PASS] $name" -ForegroundColor Green }
    catch { $script:failed++; Write-Host "[FAIL] $name - $($_.Exception.Message)" -ForegroundColor Red }
}

foreach ($page in "/", "/terminal", "/analysis", "/history", "/verify", "/agents", "/portfolio", "/onboard") {
    Check "page $page" { Invoke-WebRequest "$BaseUrl$page" -UseBasicParsing -TimeoutSec 60 | Out-Null }
}
Check "trading is locked without the admin token" {
    $code = 0
    try { Invoke-WebRequest "$BaseUrl/api/execute" -Method POST -Body '{"strategy":"Swap 0.002 ETH to USDC"}' -ContentType "application/json" -UseBasicParsing | Out-Null }
    catch { $code = [int]$_.Exception.Response.StatusCode }
    if ($code -notin 401, 503) { throw "expected 401 or 503, got $code" }
}
Check "agents API reads the chain" { Invoke-RestMethod "$BaseUrl/api/agents/list" -TimeoutSec 60 | Out-Null }

if ($Trade) {
    Check "one real testnet trade" {
        $body = @{ strategy = $Strategy } | ConvertTo-Json
        $r = Invoke-RestMethod "$BaseUrl/api/execute" -Method POST -Body $body -ContentType "application/json" -Headers @{ "x-admin-token" = $env:ADMIN_TOKEN } -TimeoutSec 900
        $r.logs | ForEach-Object { Write-Host "  $_" }
        if ($r.status -ne "executed") { throw "$($r.status): $($r.reason)" }
        Write-Host "  https://sepolia.basescan.org/tx/$($r.txHash)"
    }
}
if ($script:failed) { Write-Host "$script:failed failed" -ForegroundColor Red; exit 1 }
