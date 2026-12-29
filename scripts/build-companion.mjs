import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

if (process.platform === 'win32') {
  const net = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319');
  const output = 'dist/companion';
  fs.mkdirSync(output, { recursive: true });
  execFileSync(
    path.join(net, 'csc.exe'),
    [
      '/nologo',
      '/target:winexe',
      '/platform:x64',
      '/optimize+',
      '/utf8output',
      '/codepage:65001',
      '/win32icon:' + path.resolve('windows/QuickQuestion.ico'),
      '/out:' + path.resolve(output, 'QuickQuestion.exe'),
      '/resource:' + path.resolve('windows/Launcher.xaml') + ',Launcher.xaml',
      ...['WindowsBase', 'PresentationCore', 'PresentationFramework'].map(
        (name) => '/reference:' + path.join(net, 'WPF', name + '.dll'),
      ),
      '/reference:System.Web.Extensions.dll',
      '/reference:System.Security.dll',
      '/reference:System.Xaml.dll',
      '/reference:System.Drawing.dll',
      '/reference:System.Windows.Forms.dll',
      path.resolve('windows/Launcher.cs'),
      path.resolve('windows/LocalSearch.cs'),
      path.resolve('windows/Capture.cs'),
    ],
    { stdio: 'inherit' },
  );
}
