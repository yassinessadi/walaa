@echo off
rem The Bloc language (docs/BLOC.md):  bloc run file.bloc  |  bloc check file.bloc  |  bloc list
setlocal
set "HERE=%~dp0"
if exist "%HERE%.venv\Scripts\python.exe" (set "PY=%HERE%.venv\Scripts\python.exe") else (set "PY=python")
set "PYTHONPATH=%HERE%;%PYTHONPATH%"
"%PY%" -m walaa bloc %*
