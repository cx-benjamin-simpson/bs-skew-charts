Place third-party libraries here. For example, download Chart.js UMD build:

Windows PowerShell:
- Invoke-WebRequest https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.js -OutFile lib/chart.umd.js

Remember: Chrome extensions cannot load remote scripts at runtime; package the file locally.
