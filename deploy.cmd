@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul 2>&1
title DepthFlow - Cloudflare Pages + D1 Production Deployer

REM Always run from the project root directory even if double-clicked via shortcut or Admin prompt
pushd "%~dp0"

REM Enable ANSI colors cleanly on Windows 10/11 terminals
for /f %%a in ('echo prompt $E ^| cmd') do set "ESC=%%a"
set "C_RESET=%ESC%[0m"
set "C_BLUE=%ESC%[94m"
set "C_CYAN=%ESC%[96m"
set "C_GREEN=%ESC%[92m"
set "C_YELLOW=%ESC%[93m"
set "C_RED=%ESC%[91m"
set "C_BOLD=%ESC%[1m"

set "PROJECT_NAME=depthflow-scanner"
set "D1_NAME=depthflow-db"
set "MIGRATION_FILE=./migrations/0001_init.sql"

echo.
echo %C_BLUE%======================================================================%C_RESET%
echo %C_BOLD%   DEPTHFLOW -- BUN + CLOUDFLARE PAGES ^& D1 PRODUCTION DEPLOYER%C_RESET%
echo %C_BLUE%======================================================================%C_RESET%
echo.

REM ======================================================================
REM [1/7] ENVIRONMENT CHECK (BUN)
REM ======================================================================
echo %C_CYAN%[1/7] Checking Bun runtime environment...%C_RESET%
where bun >nul 2>&1
if errorlevel 1 goto :missing_bun

for /f "delims=" %%v in ('call bun --version 2^>nul') do set "BUN_VER=%%v"
echo %C_GREEN%  OK:%C_RESET% Bun v!BUN_VER! detected.
echo.

REM ======================================================================
REM [2/7] CLOUDFLARE AUTHENTICATION CHECK
REM ======================================================================
echo %C_CYAN%[2/7] Verifying Cloudflare Wrangler authentication...%C_RESET%
call bunx wrangler whoami >nul 2>&1
if not errorlevel 1 goto :cf_authed

echo %C_YELLOW%  Not signed in to Cloudflare. Launching browser login...%C_RESET%
call bunx wrangler login
if errorlevel 1 (
    set "FAIL_MSG=Cloudflare authentication failed or was canceled."
    goto :deploy_failed
)
call bunx wrangler whoami
if errorlevel 1 (
    set "FAIL_MSG=Unable to verify Cloudflare session after login."
    goto :deploy_failed
)
goto :after_auth

:cf_authed
echo %C_GREEN%  OK:%C_RESET% Authenticated with Cloudflare.

:after_auth
echo.

REM ======================================================================
REM [3/7] CLOUDFLARE D1 DATABASE CHECK & AUTO-BINDING
REM ======================================================================
echo %C_CYAN%[3/7] Checking Cloudflare D1 database binding in wrangler.toml...%C_RESET%
if not exist "wrangler.toml" (
    set "FAIL_MSG=wrangler.toml not found in project root."
    goto :deploy_failed
)

call bun -e "const fs=require('fs');const lines=fs.readFileSync('wrangler.toml','utf8').split('\n');const row=lines.find(function(l){return l.trim().startsWith('database_id');});const val=row?row.split('=')[1].replaceAll('\x22','').trim():'';const bad=['','00000000-0000-0000-0000-000000000000'].includes(val);process.exit(bad?2:0);"
if errorlevel 2 goto :provision_d1
if errorlevel 1 (
    set "FAIL_MSG=Failed to inspect wrangler.toml with Bun."
    goto :deploy_failed
)
echo %C_GREEN%  OK:%C_RESET% Valid D1 database_id is already configured in wrangler.toml.
goto :after_d1

:provision_d1
echo %C_YELLOW%  Placeholder or missing database_id detected. Provisioning %D1_NAME%...%C_RESET%
set "D1_TMP=%TEMP%\depthflow_d1_out_%RANDOM%.txt"
call bunx wrangler d1 create %D1_NAME% > "!D1_TMP!" 2>&1
type "!D1_TMP!"

REM Extract returned UUID from wrangler d1 create output and auto-patch wrangler.toml
call bun -e "const fs=require('fs');const out=fs.readFileSync(process.argv[1],'utf8');const re=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ig;const zero='00000000-0000-0000-0000-000000000000';const raw=out.match(re)?out.match(re):[];const hits=raw.filter(function(u){return u.toLowerCase()===zero?false:true;});if(hits[0]){const lines=fs.readFileSync('wrangler.toml','utf8').split('\n').map(function(l){return l.trim().startsWith('database_id')?'database_id = \x22'+hits[0]+'\x22':l;});fs.writeFileSync('wrangler.toml',lines.join('\n'));console.log('  Updated wrangler.toml with database_id:',hits[0]);process.exit(0);}process.exit(3);" "!D1_TMP!"
set "PARSE_RC=!ERRORLEVEL!"
if exist "!D1_TMP!" del /q "!D1_TMP!" >nul 2>&1

if "!PARSE_RC!"=="0" goto :d1_updated

echo %C_YELLOW%  Checking if %D1_NAME% already exists in your Cloudflare account...%C_RESET%
set "D1_LIST_TMP=%TEMP%\depthflow_d1_list_%RANDOM%.json"
call bunx wrangler d1 list --json > "!D1_LIST_TMP!" 2>nul
call bun -e "const fs=require('fs');try{const list=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));const arr=Array.isArray(list)?list:[];const hit=arr.find(function(d){return d?d.name==='%D1_NAME%':false;});if(hit?hit.uuid:false){const lines=fs.readFileSync('wrangler.toml','utf8').split('\n').map(function(l){return l.trim().startsWith('database_id')?'database_id = \x22'+hit.uuid+'\x22':l;});fs.writeFileSync('wrangler.toml',lines.join('\n'));console.log('  Linked existing %D1_NAME% database_id:',hit.uuid);process.exit(0);}}catch(e){}process.exit(4);" "!D1_LIST_TMP!"
set "LIST_RC=!ERRORLEVEL!"
if exist "!D1_LIST_TMP!" del /q "!D1_LIST_TMP!" >nul 2>&1

if "!LIST_RC!"=="0" goto :d1_updated

echo.
echo %C_YELLOW%  ACTION REQUIRED:%C_RESET% Copy the database_id UUID printed above and paste it into:
echo     wrangler.toml  --^>  database_id = "YOUR-UUID-HERE"
echo   Then double-click deploy.cmd again.
goto :end_pause_error

:d1_updated
echo %C_GREEN%  OK:%C_RESET% wrangler.toml automatically updated with your D1 database_id.

:after_d1
echo.

REM ======================================================================
REM [4/7] INSTALL, TYPECHECK & BUILD WITH BUN
REM ======================================================================
echo %C_CYAN%[4/7] Installing dependencies, typechecking, and building production bundle...%C_RESET%

echo   --^> Running bun install...
call bun install
if errorlevel 1 (
    set "FAIL_MSG=bun install failed."
    goto :deploy_failed
)

echo   --^> Running TypeScript check ^(bunx tsc --noEmit^)...
call bunx tsc --noEmit
if errorlevel 1 (
    set "FAIL_MSG=TypeScript validation failed [tsc --noEmit]. Fix errors before deploying."
    goto :deploy_failed
)

echo   --^> Running production build ^(bun run build^)...
call bun run build
if errorlevel 1 (
    set "FAIL_MSG=Production Vite build failed."
    goto :deploy_failed
)
echo %C_GREEN%  OK:%C_RESET% Dependencies installed, TypeScript clean, and dist/ built.
echo.

REM ======================================================================
REM [5/7] REMOTE CLOUDFLARE D1 MIGRATION
REM ======================================================================
echo %C_CYAN%[5/7] Applying idempotent SQL migrations to remote D1 ^(%D1_NAME%^)...%C_RESET%
call bunx wrangler d1 execute %D1_NAME% --remote --file=%MIGRATION_FILE% --yes
if errorlevel 1 (
    set "FAIL_MSG=Remote D1 migration 0001_init.sql failed. Verify your database_id in wrangler.toml."
    goto :deploy_failed
)
if exist "./migrations/0002_ai_agent.sql" (
    call bunx wrangler d1 execute %D1_NAME% --remote --file=./migrations/0002_ai_agent.sql --yes
    if errorlevel 1 (
        set "FAIL_MSG=Remote D1 migration 0002_ai_agent.sql failed. Verify your database_id in wrangler.toml."
        goto :deploy_failed
    )
)
if exist "./migrations/0003_ai_memory_and_brain.sql" (
    call bunx wrangler d1 execute %D1_NAME% --remote --file=./migrations/0003_ai_memory_and_brain.sql --yes
    if errorlevel 1 (
        set "FAIL_MSG=Remote D1 migration 0003_ai_memory_and_brain.sql failed. Verify your database_id in wrangler.toml."
        goto :deploy_failed
    )
)
echo %C_GREEN%  OK:%C_RESET% Remote D1 schema is up to date.
echo.

REM ======================================================================
REM [6/7] CLOUDFLARE PAGES PROJECT & SECRETS SETUP
REM ======================================================================
echo %C_CYAN%[6/7] Ensuring Cloudflare Pages project ^(%PROJECT_NAME%^) ^& checking secrets...%C_RESET%
call bunx wrangler pages project create %PROJECT_NAME% --production-branch=main >nul 2>&1

set "SETUP_SECRETS=N"
set /p "SETUP_SECRETS=Is this a first-time deploy that needs JWT_SECRET & ENCRYPTION_MASTER_KEY configured? [y/N]: "
if /i "!SETUP_SECRETS!"=="Y" goto :configure_secrets
if /i "!SETUP_SECRETS!"=="YES" goto :configure_secrets
echo   --^> Skipping secret rotation ^(existing production secrets preserved^).
goto :after_secrets

:configure_secrets
echo.
set "AUTO_GEN=Y"
set /p "AUTO_GEN=Auto-generate strong 256-bit (64-char hex) secrets with Bun and upload now? [Y/n]: "
if /i "!AUTO_GEN!"=="N" goto :manual_secrets
if /i "!AUTO_GEN!"=="NO" goto :manual_secrets

echo   --^> Generating and uploading 64-char hex JWT_SECRET ^& ENCRYPTION_MASTER_KEY...
set "SEC_JWT_TMP=%TEMP%\df_sec_jwt_%RANDOM%.txt"
set "SEC_ENC_TMP=%TEMP%\df_sec_enc_%RANDOM%.txt"

call bun -e "const fs=require('fs'),crypto=require('crypto');fs.writeFileSync(process.argv[1],crypto.randomBytes(32).toString('hex'));" "!SEC_JWT_TMP!"
if errorlevel 1 (
    set "FAIL_MSG=Failed to generate JWT_SECRET with Bun."
    goto :cleanup_sec_fail
)
call bun -e "const fs=require('fs'),crypto=require('crypto');const k=crypto.randomBytes(32).toString('hex');fs.writeFileSync(process.argv[1],k);console.log('  Generated ENCRYPTION_MASTER_KEY=' + k);" "!SEC_ENC_TMP!"
if errorlevel 1 (
    set "FAIL_MSG=Failed to generate ENCRYPTION_MASTER_KEY with Bun."
    goto :cleanup_sec_fail
)

call bunx wrangler pages secret put JWT_SECRET --project-name=%PROJECT_NAME% < "!SEC_JWT_TMP!"
if errorlevel 1 (
    set "FAIL_MSG=Failed to upload JWT_SECRET to Cloudflare Pages."
    goto :cleanup_sec_fail
)

call bunx wrangler pages secret put ENCRYPTION_MASTER_KEY --project-name=%PROJECT_NAME% < "!SEC_ENC_TMP!"
if errorlevel 1 (
    set "FAIL_MSG=Failed to upload ENCRYPTION_MASTER_KEY to Cloudflare Pages."
    goto :cleanup_sec_fail
)

if exist "!SEC_JWT_TMP!" del /q "!SEC_JWT_TMP!" >nul 2>&1
if exist "!SEC_ENC_TMP!" del /q "!SEC_ENC_TMP!" >nul 2>&1
echo %C_YELLOW%  IMPORTANT:%C_RESET% Back up the ENCRYPTION_MASTER_KEY shown above in your password manager.
goto :after_secrets

:cleanup_sec_fail
if exist "!SEC_JWT_TMP!" del /q "!SEC_JWT_TMP!" >nul 2>&1
if exist "!SEC_ENC_TMP!" del /q "!SEC_ENC_TMP!" >nul 2>&1
goto :deploy_failed

:manual_secrets
echo   --^> Enter your custom JWT_SECRET when prompted:
call bunx wrangler pages secret put JWT_SECRET --project-name=%PROJECT_NAME%
if errorlevel 1 (
    set "FAIL_MSG=Failed to set JWT_SECRET."
    goto :deploy_failed
)
echo   --^> Enter your custom ENCRYPTION_MASTER_KEY when prompted ^(back this up safely^):
call bunx wrangler pages secret put ENCRYPTION_MASTER_KEY --project-name=%PROJECT_NAME%
if errorlevel 1 (
    set "FAIL_MSG=Failed to set ENCRYPTION_MASTER_KEY."
    goto :deploy_failed
)

:after_secrets
echo.

REM ======================================================================
REM [7/7] DEPLOY TO CLOUDFLARE PAGES
REM ======================================================================
echo %C_CYAN%[7/7] Deploying dist/ + Pages Functions to Cloudflare Pages ^(%PROJECT_NAME%^)...%C_RESET%
call bunx wrangler pages deploy dist --project-name=%PROJECT_NAME% --commit-dirty=true
if errorlevel 1 (
    set "FAIL_MSG=Cloudflare Pages deployment failed."
    goto :deploy_failed
)

echo.
echo %C_GREEN%======================================================================%C_RESET%
echo %C_BOLD%%C_GREEN%   DEPLOYMENT COMPLETE -- DEPTHFLOW IS LIVE ON CLOUDFLARE PAGES%C_RESET%
echo %C_GREEN%======================================================================%C_RESET%
echo   Production URL : https://%PROJECT_NAME%.pages.dev
echo   D1 Database    : %D1_NAME% ^(migrations/0001_init.sql applied^)
echo.
echo   %C_BOLD%Install as Native-Feeling PWA App:%C_RESET%
echo     - PC ^(Chrome / Edge^) : Click the Install icon in the address bar
echo     - Android ^(Chrome^)   : Tap "Install App" in the DepthFlow header/menu
echo     - iPhone ^(Safari^)    : Tap Share --^> "Add to Home Screen"
echo %C_GREEN%======================================================================%C_RESET%
echo.
popd
pause
exit /b 0

:missing_bun
echo.
echo %C_RED%  ERROR: Bun is not installed or not in your Windows PATH.%C_RESET%
echo   Install Bun on Windows by running this command in PowerShell:
echo.
echo     powershell -c "irm bun.sh/install.ps1 | iex"
echo.
echo   After installing, reopen this window or double-click deploy.cmd again.
goto :end_pause_error

:deploy_failed
echo.
echo %C_RED%======================================================================%C_RESET%
echo %C_BOLD%%C_RED%   DEPLOYMENT ABORTED%C_RESET%
echo   Reason: !FAIL_MSG!
echo %C_RED%======================================================================%C_RESET%

:end_pause_error
echo.
popd
pause
exit /b 1
