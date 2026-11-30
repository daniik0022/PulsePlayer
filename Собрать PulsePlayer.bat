@echo off
chcp 65001 >nul
title PulsePlayer - Автоматическая сборка EXE
cd /d "%~dp0"

echo ===================================================
echo     PulsePlayer - Автоматическая сборка (.exe)
echo ===================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ОШИБКА] Node.js не найден в системе!
    echo Установите Node.js с официального сайта: https://nodejs.org/
    echo После установки перезапустите этот файл.
    echo.
    pause
    exit /b 1
)

echo [1/2] Установка всех необходимых зависимостей (npm install)...
call npm install
if %errorlevel% neq 0 (
    echo [ОШИБКА] Не удалось установить зависимости! Проверьте подключение к интернету.
    pause
    exit /b %errorlevel%
)
echo.

echo [2/2] Сборка PulsePlayer.exe и упаковка в app.asar...
call node build_exe.js
if %errorlevel% neq 0 (
    echo [ОШИБКА] Произошла ошибка во время сборки!
    pause
    exit /b %errorlevel%
)
echo.

set "BUILD_DIR=build\PulsePlayer"
if not exist "%BUILD_DIR%\PulsePlayer.exe" (
    set "BUILD_DIR=build\PulsePlayer_Standalone"
)

if exist "%BUILD_DIR%\PulsePlayer.exe" (
    echo ===================================================
    echo   [УСПЕХ] Сборка полностью завершена!
    echo   Исполняемый файл: %BUILD_DIR%\PulsePlayer.exe
    echo ===================================================
    echo.
    set /p LAUNCH="Запустить PulsePlayer прямо сейчас? (Y/N, Enter = Да): "
    if /i "%LAUNCH%"=="" set LAUNCH=Y
    if /i "%LAUNCH%"=="Y" (
        echo Запускаем PulsePlayer...
        start "" "%BUILD_DIR%\PulsePlayer.exe"
    )
) else (
    echo [ОШИБКА] Не удалось обнаружить собранный PulsePlayer.exe!
    pause
)
