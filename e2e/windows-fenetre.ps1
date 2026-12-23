# Les fenêtres de Windows elles-mêmes (« Enregistrer sous », impression), que la page ne peut pas piloter.
#   voir <image.jpg>                 photo de l'écran
#   arbre <texte du titre>           contenu de la fenêtre (pour comprendre un échec)
#   enregistrer <titre> <fichier>    attend la fenêtre « Enregistrer sous », tape le chemin, valide
#   touche <touches>                frappe envoyée à la fenêtre active (SendKeys)
#   memoire <fichier>                écrit toutes les 400 ms la mémoire (Mo) de la plus grosse page et de Trame.exe
param([string]$action, [string]$a, [string]$b)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]
$tout = [System.Windows.Automation.Condition]::TrueCondition
function Chercher($titre) {
  # une fenêtre « Enregistrer sous » est rangée dans celle de Trame : on regarde les deux premiers niveaux
  foreach ($w in $AE::RootElement.FindAll($TS::Children, $tout)) {
    if ($w.Current.Name -like "*$titre*") { return $w }
    if ($w.Current.Name -like '*Trame*') { foreach ($x in $w.FindAll($TS::Children, $tout)) { if ($x.Current.Name -like "*$titre*") { return $x } } }
  }
}
Add-Type -Namespace Trame -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);'
switch ($action) {
  'voir' {
    $r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $i = New-Object System.Drawing.Bitmap $r.Width, $r.Height
    [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($r.Location, [System.Drawing.Point]::Empty, $r.Size)
    $i.Save($a, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  }
  'arbre' {
    foreach ($w in $AE::RootElement.FindAll($TS::Children, $tout)) { "fenêtre : $($w.Current.Name) [$($w.Current.ClassName)]" }
    $w = Chercher $a
    if ($w) { foreach ($e in $w.FindAll($TS::Descendants, $tout)) { "$($e.Current.ControlType.ProgrammaticName) id=$($e.Current.AutomationId) « $($e.Current.Name) »" } }
  }
  'journal' { Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-3) } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Trame|webview' } | Select-Object -First 3 | ForEach-Object { $_.Message } }
  'touche' { [System.Windows.Forms.SendKeys]::SendWait($a) }
  'enregistrer' {
    for ($i = 0; $i -lt 120 -and -not ($w = Chercher $a); $i++) { Start-Sleep -Milliseconds 250 }
    if (-not $w) { throw "la fenêtre « $a » ne s'est pas ouverte" }
    Start-Sleep -Milliseconds 700
    # comme quelqu'un au clavier : le chemin est collé (tapé touche à touche, il en manquait parfois une)
    Set-Clipboard -Value $b
    [void][Trame.Win]::SetForegroundWindow([IntPtr]$w.Current.NativeWindowHandle)
    Start-Sleep -Milliseconds 300
    [System.Windows.Forms.SendKeys]::SendWait('%n^a^v')
    Start-Sleep -Milliseconds 300
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    for ($i = 0; $i -lt 20 -and (Chercher $a); $i++) { Start-Sleep -Milliseconds 250 }
    if (Chercher $a) { throw "la fenêtre « $a » refuse « $b »" }
    'enregistré'
  }
  'memoire' {
    while ($true) {
      $m = (Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Maximum).Maximum / 1MB
      $t = (Get-Process Trame -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Maximum).Maximum / 1MB
      [IO.File]::AppendAllText($a, ('{0:0} {1:0}' -f $m, $t) + "`n")
      Start-Sleep -Milliseconds 400
    }
  }
}
