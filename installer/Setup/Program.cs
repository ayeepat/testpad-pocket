using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using Microsoft.Win32;

namespace Pocket;
static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var instance = new Mutex(true, @"Local\TestPadPocket-Setup", out var owns);
        if (!owns) { MessageBox.Show("Установщик уже открыт. Вернитесь в его окно.", "TestPad Pocket"); return; }
        try { Application.Run(new Setup()); }
        catch { MessageBox.Show("Не удалось открыть установщик. Скачайте его заново с ayeepat.com/a.", "TestPad Pocket"); }
    }
}

sealed class Setup : Form
{
    const string Manager = "chrome://extensions";
    readonly string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TestPadPocket");
    readonly Pack pack = JsonSerializer.Deserialize<Pack>(Resource("integrity.json"))!;
    readonly FlowLayoutPanel stack = new() { Dock=DockStyle.Fill, AutoScroll=true, WrapContents=false, FlowDirection=FlowDirection.TopDown };
    static readonly Color Green = Color.FromArgb(0, 100, 81);
    string Target => Installer.Target(root);

    static byte[] Resource(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)!;
        using var data = new MemoryStream();
        stream.CopyTo(data); return data.ToArray();
    }
    public Setup()
    {
        Text = "TestPad Pocket";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96,96);
        Font = new Font("Segoe UI", 10);
        BackColor = Color.White;
        ForeColor = Color.FromArgb(21,48,44);
        ClientSize = new Size(560, 590);
        MinimumSize = new Size(390,340);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(stack);
        stack.Padding = new Padding(22);
        stack.SizeChanged += (_,_) => ResizeRows();
        Intro();
    }
    void ResizeRows()
    {
        foreach (Control row in stack.Controls)
            row.MaximumSize = new Size(Math.Max(210, stack.ClientSize.Width - stack.Padding.Horizontal -
                SystemInformation.VerticalScrollBarWidth - row.Margin.Horizontal), 0);
    }
    Label Line(string text, bool title=false)
    {
        var label = new Label { Text=text, AutoSize=true, Margin=new Padding(5,5,5,8), UseMnemonic=false };
        if (title) label.Font = new Font("Segoe UI",16,FontStyle.Bold);
        stack.Controls.Add(label); ResizeRows();
        return label;
    }
    Button ActionButton(string text, Action run, bool main=false)
    {
        var button = new Button { Text=text, AutoSize=true, Padding=new Padding(10,5,10,5), FlatStyle=FlatStyle.Flat,
            Cursor=Cursors.Hand, BackColor=main ? Green : Color.White, ForeColor=main ? Color.White : Green,
            Margin=new Padding(5,4,5,4) };
        button.Click += (_,_) => {
            try { run(); }
            catch { MessageBox.Show("Действие недоступно. Откройте папку или введите адрес вручную.",Text); }
        };
        stack.Controls.Add(button);
        ResizeRows();
        return button;
    }
    void Intro()
    {
        stack.Controls.Clear();
        Line("TestPad Pocket   ·   " + pack.version, true);
        Line("В браузере расширение называется «" + Installer.BrowserName + "». Это помощник для OnlineTestPad. Рекламу он не блокирует.");
        Line("Подготовим файлы для Google Chrome. Расширение вы добавите сами. Режим разработчика и разрешения остаются под вашим контролем.");
        Line("По вашей команде расширение передаёт задание и рисунки OnlineTestPad в 302.ai или Polza.ai (иногда обоим) и показывает решение. Автозаполнение можно отключить. Тест не отправляется.");
        Line("Папка на этом компьютере:\n" + Target);
        Line("При обновлении сохраним старую папку рядом. Пароль вводится только в расширении.");
        ActionButton("Подготовить файлы", Prepare, true);
        ActionButton("Отмена", Close);
    }
    static int ChromeVersion()
    {
        string[] roots = [Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
          Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)];
        var paths = roots.Select(r=>Path.Combine(r,@"Google\Chrome\Application\chrome.exe")).ToList();
        foreach (var hive in new[]{Registry.CurrentUser, Registry.LocalMachine})
        {
            using var key = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe");
            if (key?.GetValue(null) is string path && Path.IsPathFullyQualified(path.Trim('"')) && !path.Trim('"').StartsWith(@"\\"))
                paths.Add(path.Trim('"'));
        }
        return paths.Where(File.Exists).Select(p=>FileVersionInfo.GetVersionInfo(p).FileMajorPart).DefaultIfEmpty(0).Max();
    }
    void Prepare()
    {
        try
        {
            if (!OperatingSystem.IsWindowsVersionAtLeast(10))
                throw new InvalidOperationException("Нужна Windows 10 или 11. На другом компьютере откройте ayeepat.com/a.");
            int major = ChromeVersion();
            if (major == 0) throw new InvalidOperationException("Google Chrome не найден. Установите его или выберите другой браузер на ayeepat.com/a.");
            if (major < 116) throw new InvalidOperationException("Обновите Google Chrome до версии 116 или новее.");
            var existing = Installer.Previous(root);
            if (existing != null && MessageBox.Show("В папке найден TestPad Pocket " + existing +
                ". Заменить файлы и сохранить предыдущую папку рядом?", Text, MessageBoxButtons.YesNo,
                MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            var old = Installer.Prepare(root,Resource("TestPad.zip"),pack,existing);
            stack.Controls.Clear();
            Line("Папка готова", true);
            Line("Ещё не установлено. Завершите добавление в Google Chrome.");
            Line("1   Вставьте в адресную строку:   " + Manager);
            ActionButton("Открыть расширения", () => {
                Clipboard.SetText(Manager);
                MessageBox.Show("Адрес скопирован. В Chrome нажмите Ctrl + L, затем Ctrl + V и Enter.",Text);
            });
            if (old != null) Line("Если папка уже подключена, нажмите «Обновить» на карточке TestPad Pocket или «" + Installer.BrowserName + "». Копия: " + old);
            Line("2   Если разрешено, включите «Режим разработчика».");
            Line("3   Нажмите «Загрузить распакованное расширение» и выберите папку Extension. Если Chrome принимает папки, перетащите её отсюда:");
            var folder = ActionButton("▰  Extension    →    Chrome", ShowFolder, true);
            folder.AccessibleDescription = "Перетащите папку в окно расширений или откройте её.";
            Point down = Point.Empty;
            folder.MouseDown += (_,e) => down=e.Location;
            folder.MouseMove += (_,e) => {
                if (e.Button != MouseButtons.Left || Math.Abs(e.X-down.X)+Math.Abs(e.Y-down.Y) < SystemInformation.DragSize.Width) return;
                try { folder.DoDragDrop(new DataObject(DataFormats.FileDrop,new[]{Target}),DragDropEffects.Copy); }
                catch { MessageBox.Show("Используйте «Показать папку».", Text); }
            };
            ActionButton("Показать папку",ShowFolder);
            ActionButton("Скопировать путь",()=>Clipboard.SetText(Target));
            ActionButton("Не получается?",()=>MessageBox.Show("Скопируйте путь и вставьте его в окне выбора папки. Проверьте разрешения. Если браузер сообщает о запрете администратора, обратитесь к нему.",Text));
        }
        catch (InvalidOperationException ex) { MessageBox.Show(ex.Message,Text); }
        catch (UnauthorizedAccessException) { MessageBox.Show("Нет доступа к папке. Проверьте права записи или обратитесь к администратору.",Text); }
        catch (IOException) { MessageBox.Show("Папка недоступна. Закройте другие установщики и проверьте свободное место. Если есть копия Previous, сохраните её.",Text); }
        catch { MessageBox.Show("Не удалось проверить файлы. Скачайте установщик заново. Если папка уже существует, проверьте её содержимое.",Text); }
    }
    void ShowFolder() => Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe")) { UseShellExecute=false, ArgumentList={Target} });
}
