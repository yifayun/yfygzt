// Bootstrap for the NSIS installer.
// Chinese usernames make %TEMP% contain non-ASCII paths; the NSIS stub then fails with
// "Error writing temporary file". This launcher forces TEMP/TMP onto %SystemDrive%\yfy-temp
// (ASCII-only), extracts the embedded NSIS payload, and runs it.
using System;
using System.Collections;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class Program
{
    private const string TempFolderName = "yfy-temp";
    private const string PayloadName = "yfy-setup-payload.exe";

    private static int Main(string[] args)
    {
        try
        {
            string selfPath = GetSelfPath();
            string driveRoot = Path.GetPathRoot(Environment.SystemDirectory);
            if (string.IsNullOrEmpty(driveRoot)) driveRoot = @"C:\";
            string tempRoot = Path.Combine(driveRoot, TempFolderName);
            Directory.CreateDirectory(tempRoot);

            Environment.SetEnvironmentVariable("TEMP", tempRoot, EnvironmentVariableTarget.Process);
            Environment.SetEnvironmentVariable("TMP", tempRoot, EnvironmentVariableTarget.Process);

            string payloadPath = Path.Combine(tempRoot, PayloadName);
            ExtractPayload(selfPath, payloadPath);

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = payloadPath;
            psi.UseShellExecute = false;
            psi.WorkingDirectory = Path.GetDirectoryName(selfPath) ?? tempRoot;
            psi.Arguments = QuoteArgs(args);
            psi.EnvironmentVariables["TEMP"] = tempRoot;
            psi.EnvironmentVariables["TMP"] = tempRoot;

            using (Process process = Process.Start(psi))
            {
                if (process == null)
                {
                    Fail("无法启动安装程序。");
                    return 1;
                }
                process.WaitForExit();
                return process.ExitCode;
            }
        }
        catch (Exception ex)
        {
            Fail(ex.Message);
            return 1;
        }
    }

    private static string GetSelfPath()
    {
        try
        {
            string path = Process.GetCurrentProcess().MainModule.FileName;
            if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
        }
        catch
        {
        }
        return typeof(Program).Assembly.Location;
    }

    private static string QuoteArgs(string[] args)
    {
        if (args == null || args.Length == 0) return string.Empty;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < args.Length; i++)
        {
            if (i > 0) sb.Append(' ');
            string arg = args[i] ?? string.Empty;
            if (arg.Length == 0)
            {
                sb.Append("\"\"");
                continue;
            }
            bool quote = arg.IndexOfAny(new char[] { ' ', '\t', '"' }) >= 0;
            if (!quote)
            {
                sb.Append(arg);
                continue;
            }
            sb.Append('"');
            sb.Append(arg.Replace("\"", "\\\""));
            sb.Append('"');
        }
        return sb.ToString();
    }

    private static void ExtractPayload(string selfPath, string payloadPath)
    {
        using (FileStream stream = File.OpenRead(selfPath))
        {
            if (stream.Length < 8)
            {
                throw new InvalidOperationException("安装包损坏：文件过小。");
            }

            stream.Seek(-8, SeekOrigin.End);
            byte[] sizeBytes = new byte[8];
            int read = stream.Read(sizeBytes, 0, 8);
            if (read != 8)
            {
                throw new InvalidOperationException("安装包损坏：无法读取载荷长度。");
            }

            long payloadLength = BitConverter.ToInt64(sizeBytes, 0);
            if (payloadLength <= 0 || payloadLength > stream.Length - 8)
            {
                throw new InvalidOperationException("安装包损坏：载荷长度无效。");
            }

            long payloadOffset = stream.Length - 8 - payloadLength;
            stream.Seek(payloadOffset, SeekOrigin.Begin);

            using (FileStream output = File.Create(payloadPath))
            {
                byte[] buffer = new byte[1024 * 1024];
                long remaining = payloadLength;
                while (remaining > 0)
                {
                    int chunk = (int)Math.Min(buffer.Length, remaining);
                    int n = stream.Read(buffer, 0, chunk);
                    if (n <= 0)
                    {
                        throw new InvalidOperationException("安装包损坏：载荷读取中断。");
                    }
                    output.Write(buffer, 0, n);
                    remaining -= n;
                }
            }
        }
    }

    private static void Fail(string message)
    {
        try
        {
            MessageBoxW(
                IntPtr.Zero,
                "易付云工作台安装失败：\n\n" + message +
                "\n\n可改用同目录的 portable 免安装版，或把安装包加入杀毒软件白名单后重试。",
                "易付云工作台",
                0x00000010);
        }
        catch
        {
            Console.Error.WriteLine(message);
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);
}
