param(
    [ValidateSet("start", "stop", "restart", "logs", "status")]
    [string]$Action = "start"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Test-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw "Docker não encontrado. Instale e inicie o Docker Desktop antes de continuar."
    }

    docker compose version | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Compose não está disponível. Atualize o Docker Desktop."
    }

    docker info | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "O Docker Desktop está instalado, mas não está em execução."
    }
}

switch ($Action.ToLowerInvariant()) {
    "start" {
        if (-not (Test-Path ".env")) {
            throw "Arquivo .env não encontrado. Execute: Copy-Item .env.docker.example .env e preencha as credenciais."
        }

        Test-Docker
        docker compose up --build -d
        if ($LASTEXITCODE -ne 0) { throw "Falha ao iniciar o GoSchool." }

        Write-Host ""
        Write-Host "GoSchool iniciado." -ForegroundColor Green
        Write-Host "Endereços disponíveis na rede:"
        $port = "3000"
        if (Test-Path ".env") {
            $portLine = Get-Content ".env" | Where-Object { $_ -match '^\\s*GOSCHOOL_PORT\\s*=' } | Select-Object -First 1
            if ($portLine -match '^\\s*GOSCHOOL_PORT\\s*=\\s*(\\d+)') { $port = $Matches[1] }
        }
        $addresses = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object {
                $_.IPAddress -notlike "127.*" -and
                $_.IPAddress -notlike "169.254.*" -and
                $_.AddressState -eq "Preferred"
            } |
            Select-Object -ExpandProperty IPAddress -Unique

        foreach ($address in $addresses) {
            Write-Host "  http://$($address):$port"
        }
        Write-Host ""
        Write-Host "Ver estado: .\goschool.ps1 status"
        Write-Host "Ver logs:   .\goschool.ps1 logs"
        Write-Host "Encerrar:   .\goschool.ps1 stop"
    }
    "stop" {
        Test-Docker
        docker compose down
        if ($LASTEXITCODE -ne 0) { throw "Falha ao encerrar o GoSchool." }
    }
    "restart" {
        if (-not (Test-Path ".env")) { throw "Arquivo .env não encontrado." }
        Test-Docker
        docker compose up --build -d
        if ($LASTEXITCODE -ne 0) { throw "Falha ao reiniciar o GoSchool." }
    }
    "logs" {
        Test-Docker
        docker compose logs --tail=100 -f
    }
    "status" {
        Test-Docker
        docker compose ps
    }
}
