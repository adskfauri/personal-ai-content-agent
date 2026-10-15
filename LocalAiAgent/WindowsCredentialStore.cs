using System.Runtime.InteropServices;
using System.Text;

namespace SocialAI.LocalAiAgent;

internal static class WindowsCredentialStore
{
    private const string Target = "SocialAI.LocalAiAgent";
    private const uint GenericCredential = 1;
    private const uint PersistLocalMachine = 2;

    public static string? Read()
    {
        if (!OperatingSystem.IsWindows() || !CredRead(Target, GenericCredential, 0, out var pointer)) return null;
        try
        {
            var credential = Marshal.PtrToStructure<NativeCredential>(pointer);
            if (credential.CredentialBlob == IntPtr.Zero || credential.CredentialBlobSize == 0) return null;
            var bytes = new byte[checked((int)credential.CredentialBlobSize)];
            try
            {
                Marshal.Copy(credential.CredentialBlob, bytes, 0, bytes.Length);
                return Encoding.Unicode.GetString(bytes).TrimEnd('\0');
            }
            finally { Array.Clear(bytes); }
        }
        finally { CredFree(pointer); }
    }

    public static bool Write(string secret)
    {
        if (!OperatingSystem.IsWindows() || string.IsNullOrWhiteSpace(secret)) return false;
        var bytes = Encoding.Unicode.GetBytes(secret + "\0");
        var blob = Marshal.AllocHGlobal(bytes.Length);
        try
        {
            Marshal.Copy(bytes, 0, blob, bytes.Length);
            var credential = new NativeCredential
            {
                Type = GenericCredential,
                TargetName = Target,
                CredentialBlobSize = (uint)bytes.Length,
                CredentialBlob = blob,
                Persist = PersistLocalMachine,
                UserName = Environment.UserName,
            };
            return CredWrite(ref credential, 0);
        }
        finally { Marshal.FreeHGlobal(blob); }
    }

    public static void SaveKeyFromConsole()
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("Interactive key storage is supported only in Windows Credential Manager.");
        Console.WriteLine("Enter the Local AI Agent key. Input is hidden and the value will not be printed.");
        var characters = new List<char>();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter) break;
            if (key.Key == ConsoleKey.Backspace)
            {
                if (characters.Count > 0) characters.RemoveAt(characters.Count - 1);
                continue;
            }
            if (!char.IsControl(key.KeyChar)) characters.Add(key.KeyChar);
        }

        Console.WriteLine();
        var characterBuffer = characters.ToArray();
        try
        {
            var secret = new string(characterBuffer);
            if (secret.Length < 32) throw new InvalidOperationException("Agent key must contain at least 32 characters.");
            if (!Write(secret)) throw new InvalidOperationException("Windows Credential Manager rejected the key.");
            Console.WriteLine("Stored in the current Windows user's Credential Manager. The value was not displayed.");
        }
        finally
        {
            Array.Clear(characterBuffer);
            characters.Clear();
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct NativeCredential
    {
        public uint Flags;
        public uint Type;
        [MarshalAs(UnmanagedType.LPWStr)] public string? TargetName;
        [MarshalAs(UnmanagedType.LPWStr)] public string? Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        [MarshalAs(UnmanagedType.LPWStr)] public string? TargetAlias;
        [MarshalAs(UnmanagedType.LPWStr)] public string? UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredWrite(ref NativeCredential credential, uint flags);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern void CredFree(IntPtr buffer);
}
