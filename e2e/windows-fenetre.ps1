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
Add-Type -Namespace Trame -Name Win -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
'@
function Controle($w, $id, $sorte) {
  foreach ($e in $w.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $id)))) {
    if ($e.Current.ClassName -eq $sorte -and $e.Current.NativeWindowHandle) { return [IntPtr]$e.Current.NativeWindowHandle }
  }
}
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
  'touche' { [System.Windows.Forms.SendKeys]::SendWait($a) }
  'enregistrer' {
    for ($i = 0; $i -lt 120 -and -not ($w = Chercher $a); $i++) { Start-Sleep -Milliseconds 250 }
    if (-not $w) { throw "la fenêtre « $a » ne s'est pas ouverte" }
    Start-Sleep -Milliseconds 700
    # les contrôles d'origine de Windows, par leur numéro et leur sorte (la barre d'adresse porte aussi le 1001)
    $champ = Controle $w '1001' 'Edit'; $bouton = Controle $w '1' 'Button'
    if (-not $champ -or -not $bouton) { throw 'champ du nom de fichier ou bouton introuvable' }
    [void][Trame.Win]::SendMessage($champ, 0x000C, [IntPtr]::Zero, $b)          # WM_SETTEXT
    Start-Sleep -Milliseconds 300
    [void][Trame.Win]::PostMessage($bouton, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) # BM_CLICK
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
