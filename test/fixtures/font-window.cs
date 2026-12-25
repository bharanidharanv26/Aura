using System;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

class FontFixture {
  [STAThread]
  static void Main(string[] args) {
    var form = new Form { Text = "AURA disposable font test", Width = 400, Height = 220,
      StartPosition = FormStartPosition.CenterScreen };
    var size = new TextBox { AccessibleName = "Font size", Text = "11", Location = new Point(30, 48) };
    var decoy = new TextBox { AccessibleName = "Page size", Text = "99", Location = new Point(220, 48) };
    int changes = 0;
    var proof = new Label { AutoSize = true, Location = new Point(30, 110) };
    Action render = () => {
      proof.Text = "Value " + size.Text + "; page " + decoy.Text + "; edits " + changes;
    };
    size.TextChanged += delegate { changes++; render(); };
    decoy.TextChanged += delegate { changes++; render(); };
    render();
    form.Controls.AddRange(new Control[] {
      new Label { Text = "Font size", Location = new Point(30, 20) }, size,
      new Label { Text = "Page size", Location = new Point(220, 20) }, decoy, proof
    });
    form.Shown += delegate {
      form.BeginInvoke(new Action(delegate {
        form.Activate();
        size.Focus();
        if (args.Length == 0) Console.WriteLine(form.Handle.ToString());
      }));
      if (args.Length == 1 && args[0] == "--standalone") return;
      var thread = new Thread(delegate() {
        for (;;) {
          var line = Console.ReadLine();
          form.Invoke(new Action(delegate {
            if (line == null || line == "close") { form.Close(); return; }
            if (line == "move") size.Top += 48;
            if (line == "duplicate") decoy.AccessibleName = "Font size";
            if (line == "focus") { Console.WriteLine(form.ContainsFocus); return; }
            Console.WriteLine(size.Text + ":" + decoy.Text + ":" + changes);
          }));
          if (line == null || line == "close") return;
        }
      });
      thread.IsBackground = true;
      thread.Start();
    };
    Application.Run(form);
  }
}
