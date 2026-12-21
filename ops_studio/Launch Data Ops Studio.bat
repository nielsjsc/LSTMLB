@echo off
title BaseballValues Data Ops Studio
cd /d "%~dp0.."

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] Could not find .venv\Scripts\python.exe in %CD%
    pause
    exit /b 1
)

".venv\Scripts\python.exe" manage.py studio
if errorlevel 1 (
    echo.
    echo [ERROR] Data Ops Studio exited with an error.
    pause
)
