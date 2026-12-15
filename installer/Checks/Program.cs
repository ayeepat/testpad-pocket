using System.Text.Json;
using Pocket;
string temp = Directory.CreateTempSubdirectory("tpp-").FullName;
var root = Path.Combine(temp,"Расширение с пробелом");
var data = File.ReadAllBytes("dist/TestPad.zip");
var pack = JsonSerializer.Deserialize<Pack>(File.ReadAllBytes("dist/integrity.json"))!;
void Check(bool condition) { if (!condition) throw new Exception("Check failed"); }
void Reject<T>(Action test) where T:Exception
{
    try { test(); } catch (T) { return; }
    throw new Exception("Unexpected success");
}
try
{
    Check(Installer.Previous(root)==null);
    Reject<InvalidOperationException>(()=>Installer.Prepare(root,data,pack,null,freeSpace:1));
    Reject<InvalidDataException>(()=>Installer.Prepare(root,data[..^5],pack,null));
    Check(Installer.Prepare(root,data,pack,null)==null);
    var old = Installer.Previous(root);
    Check(old==pack.version);
    string mark = Path.Combine(Installer.Target(root),"prior");
    File.WriteAllText(mark,"keep");
    Reject<IOException>(()=>Installer.Prepare(root,data,pack,null));
    Reject<IOException>(()=>Installer.Prepare(root,data,pack,old,()=>throw new IOException()));
    Check(File.Exists(mark));
    var backup=Installer.Prepare(root,data,pack,old)!;
    Check(!File.Exists(mark) && File.Exists(Path.Combine(backup,"prior")));
    Reject<InvalidDataException>(()=>Installer.Prepare(root,data,pack with {version="99.99.99"},old));
    Check(Installer.Previous(root)==old);
    Check(!Directory.EnumerateDirectories(root,"stage-*").Any());
    using (var gate = File.Create(Path.Combine(root,"prepare.lock")))
        Reject<IOException>(()=>Installer.Prepare(root,data,pack,old));
    Console.WriteLine("PASS: extraction, Cyrillic + spaces, low disk, corrupt data, version, replacement, rollback, concurrency");
}
finally { Directory.Delete(temp,true); }
