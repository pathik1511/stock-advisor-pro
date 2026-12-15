@echo off
echo Killing Stock Advisor Pro processes...
taskkill /F /IM "Stock Advisor Pro.exe" 2>nul
taskkill /F /IM "electron.exe" 2>nul
timeout /t 2 /nobreak >nul

echo Clearing Stock Advisor Pro cache...
rmdir /s /q "%APPDATA%\Stock Advisor Pro\Cache" 2>nul
rmdir /s /q "%APPDATA%\Stock Advisor Pro\Code Cache" 2>nul
rmdir /s /q "%APPDATA%\Stock Advisor Pro\GPUCache" 2>nul
rmdir /s /q "%APPDATA%\Stock Advisor Pro\DawnCache" 2>nul
rmdir /s /q "%APPDATA%\Stock Advisor Pro\DawnGraphiteCache" 2>nul
rmdir /s /q "%APPDATA%\Stock Advisor Pro\DawnWebGPUCache" 2>nul
rmdir /s /q "%APPDATA%\Stock Advisor Pro\Service Worker" 2>nul

echo Clearing Electron dev cache...
rmdir /s /q "%APPDATA%\Electron\Cache" 2>nul
rmdir /s /q "%APPDATA%\Electron\Code Cache" 2>nul
rmdir /s /q "%APPDATA%\Electron\GPUCache" 2>nul

echo.
echo === Cache cleared. ===
echo Now run:  node_modules\.bin\electron . --dev --disable-http-cache
echo.
pause
