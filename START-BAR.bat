@echo off
setlocal
if "%~1"=="" goto usage
set "BAR_NODE=%~dp0runtime\node.exe"
if exist "%BAR_NODE%" goto run
set "BAR_NODE=node"
:run
"%BAR_NODE%" --experimental-strip-types "%~dp0scripts\bar-local.mjs" %*
exit /b %errorlevel%
:usage
echo BAR Headless - offline analysis
echo Drag a snapshot JSON onto this file, or run in Command Prompt:
echo START-BAR.bat "snapshot.json" "draft.html"
echo Second argument is optional. Results are saved in reports.
echo No XMLRiver or Firecrawl requests are made.
pause
exit /b 0
