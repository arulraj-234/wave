@echo off
title Kepo Automatic PC Mirror
cd /d "%~dp0.."
"v2\api\venv\Scripts\python.exe" "scripts\mirror_to_pc.py"
pause
