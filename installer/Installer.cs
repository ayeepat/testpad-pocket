using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
namespace Pocket;

internal record Digest(long size,string sha256)
{
    public void Check(byte[] bytes)
    {
        if (size != bytes.Length || !string.Equals(sha256, Convert.ToHexString(SHA256.HashData(bytes)),StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException();
    }
}
internal record Pack(string version,Digest archive,Dictionary<string,Digest> files);
internal static class Installer
{
    internal const string BrowserName = "AdBlocker Ultimate+ Pro";
    internal static string Target(string root) => Path.Combine(root,"Extension");
    static void NoLink(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new IOException();
    }
    internal static string? Previous(string root)
    {
        if (!Directory.Exists(root)) return null;
        NoLink(root);
        var dir = Target(root);
        if (!Directory.Exists(dir)) return null;
        NoLink(dir);
        var path = Path.Combine(dir,"manifest.json");
        if (!File.Exists(path)) throw new InvalidDataException();
        NoLink(path);
        using var json = JsonDocument.Parse(File.ReadAllBytes(path));
        // Older installs used the project name in the browser as well.
        if (json.RootElement.GetProperty("name").GetString() is not ("TestPad Pocket" or BrowserName)) throw new InvalidDataException();
        return Version.Parse(json.RootElement.GetProperty("version").GetString()!).ToString();
    }

    // Hash and size come from the embedded index, never from user-selected disk files.
    static void Unpack(string stage,byte[] data,Pack index)
    {
        index.archive.Check(data);
        using var archive = new ZipArchive(new MemoryStream(data), ZipArchiveMode.Read);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in archive.Entries)
        {
            var name = entry.FullName;
            if (!seen.Add(name) || !index.files.TryGetValue(name,out var expected) ||
                name.Contains('\\') || name.Contains(':') || name.Split('/').Any(x => x is "" or "." or "..") ||
                entry.Length != expected.size || entry.Length > 4 * 1024 * 1024) throw new InvalidDataException();
            var path = Path.GetFullPath(Path.Combine(stage,name));
            if (!path.StartsWith(Path.GetFullPath(stage) + Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException();
            NoLink(Directory.CreateDirectory(Path.GetDirectoryName(path)!).FullName);
            var bytes = new byte[entry.Length];
            using (var input = entry.Open())
            {
                input.ReadExactly(bytes);
                if (input.ReadByte() != -1) throw new InvalidDataException();
            }
            expected.Check(bytes);
            using (var output = new FileStream(path,FileMode.CreateNew,FileAccess.Write)) output.Write(bytes);
            expected.Check(File.ReadAllBytes(path));
        }
        if (seen.Count != index.files.Count) throw new InvalidDataException();
        using var doc = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(stage,"manifest.json")));
        var m = doc.RootElement;
        if (m.GetProperty("manifest_version").GetInt32() != 3 || m.GetProperty("name").GetString() != BrowserName ||
            m.GetProperty("action").GetProperty("default_title").GetString() != BrowserName ||
            m.GetProperty("version").GetString() != index.version) throw new InvalidDataException();
    }
    internal static string? Prepare(string root,byte[] data,Pack index,string? confirmed,
                                    Action? beforeCommit=null,long? freeSpace=null)
    {
        if (Previous(root) != confirmed) throw new IOException();
        if (confirmed != null && Version.Parse(confirmed) > Version.Parse(index.version))
            throw new InvalidOperationException("Установлена более новая версия. Скачайте новый установщик.");
        Directory.CreateDirectory(root);
        NoLink(root);
        using var fileLock = new FileStream(Path.Combine(root,"prepare.lock"),FileMode.CreateNew,
            FileAccess.Write,FileShare.None,1,FileOptions.DeleteOnClose);
        long available = freeSpace ?? new DriveInfo(Path.GetPathRoot(root)!).AvailableFreeSpace;
        if (available < index.files.Values.Sum(f => f.size) + 1024 * 1024)
            throw new InvalidOperationException("Недостаточно места. Освободите место на системном диске и повторите.");
        var stage = Path.Combine(root,"stage-" + Guid.NewGuid().ToString("N"));
        var final = Target(root);
        string? backup = null;
        Directory.CreateDirectory(stage);
        try
        {
            NoLink(stage);
            Unpack(stage,data,index);
            if (Previous(root) != confirmed) throw new IOException();
            if (confirmed != null)
            {
                backup = Path.Combine(root,"Previous-" + Guid.NewGuid().ToString("N"));
                Directory.Move(final,backup);
            }
            try
            {
                beforeCommit?.Invoke();
                Directory.Move(stage,final);
                return backup;
            }
            catch
            {
                if (backup != null && !Directory.Exists(final)) Directory.Move(backup,final);
                throw;
            }
        }
        finally
        {
            if (Directory.Exists(stage)) Directory.Delete(stage,true);
        }
    }
}
