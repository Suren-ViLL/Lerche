@echo off
rem lerche launcher for the packaged Windows app: <install>\resources\cli\lerche.cmd
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\Lerche.exe" "%~dp0lerche.cjs" %*
endlocal
