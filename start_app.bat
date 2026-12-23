@echo off
chcp 65001 > nul
set PYTHONIOENCODING=utf-8
title Workout Tracker - home sync
cd /d "%~dp0"

set "PY="
python --version > nul 2>&1 && set "PY=python"
if not defined PY py -3 --version > nul 2>&1 && set "PY=py -3"
if not defined PY (
  echo Python is not installed on this PC.
  echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH",
  echo then open this file again.
  pause
  exit /b 1
)

%PY% server\serve.py
pause
