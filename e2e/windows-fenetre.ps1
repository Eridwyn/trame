# Les fenêtres de Windows elles-mêmes (« Enregistrer sous », impression), que la page ne peut pas piloter.
#   voir <image.jpg>                 photo de l'écran
#   arbre <texte du titre>           contenu de la fenêtre (pour comprendre un échec)
#   enregistrer <titre> <fichier>    attend la fenêtre « Enregistrer sous », tape le chemin, valide
#   agrandir                         fenêtre de Trame en plein écran
#   imprimer                         dans la fenêtre d'impression : « Enregistrer au format PDF », puis « Enregistrer »
#   compter <titre>                  nombre de fenêtres ouvertes portant ce titre (dans Trame ou à côté)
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
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
'@
# attend un élément de la fenêtre de Trame (un des noms donnés, anglais ou français) et clique dessus à la souris
function Cliquer($noms, $sorte) {
  for ($i = 0; $i -lt 40; $i++) {
    foreach ($e in (Chercher 'Trame').FindAll($TS::Descendants, $tout)) {
      if ($noms -contains $e.Current.Name -and $e.Current.ControlType.ProgrammaticName -like "*$sorte" -and -not $e.Current.IsOffscreen) {
        $r = $e.Current.BoundingRectangle
        [void][Trame.Win]::SetCursorPos($r.X + $r.Width / 2, $r.Y + $r.Height / 2); Start-Sleep -Milliseconds 150
        [Trame.Win]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); [Trame.Win]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
        return
      }
    }
    Start-Sleep -Milliseconds 300
  }
  throw "« $($noms[0]) » introuvable dans la fenêtre d'impression"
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
  'agrandir' { [void][Trame.Win]::ShowWindow([IntPtr](Chercher 'Trame').Current.NativeWindowHandle, 3) }
  'imprimer' {
    # la fenêtre d'impression : ouvrir la liste des imprimantes, « Enregistrer au format PDF », puis « Enregistrer »
    Cliquer @('Microsoft Print to PDF', 'Save as PDF', 'Enregistrer au format PDF') 'Text'
    Start-Sleep -Milliseconds 800
    Cliquer @('Save as PDF', 'Enregistrer au format PDF') 'ListItem'
    Start-Sleep -Milliseconds 2500
    Cliquer @('Save', 'Enregistrer') 'Button'
  }
  'compter' {
    $n = 0
    foreach ($w in $AE::RootElement.FindAll($TS::Children, $tout)) {
      if ($w.Current.Name -like "*$a*") { $n++ }
      if ($w.Current.Name -like '*Trame*') { foreach ($x in $w.FindAll($TS::Children, $tout)) { if ($x.Current.Name -like "*$a*") { $n++ } } }
    }
    $n
  }
  'touche' { [System.Windows.Forms.SendKeys]::SendWait($a) }
  'enregistrer' {
    for ($i = 0; $i -lt 120 -and -not ($w = Chercher $a); $i++) { Start-Sleep -Milliseconds 250 }
    if (-not $w) { throw "la fenêtre « $a » ne s'est pas ouverte" }
    Start-Sleep -Milliseconds 700
    # comme quelqu'un au clavier : le chemin est collé (tapé touche à touche, il en manquait parfois une)
    # puis relu : la fenêtre prend parfois la main en retard, et le nom proposé resterait en place
    for ($i = 0; $i -lt 8; $i++) {
      [void][Trame.Win]::SetForegroundWindow([IntPtr]$w.Current.NativeWindowHandle)
      Start-Sleep -Milliseconds 300
      Set-Clipboard -Value $b
      [System.Windows.Forms.SendKeys]::SendWait('%n^a^v')
      Start-Sleep -Milliseconds 300
      Set-Clipboard -Value '-'
      [System.Windows.Forms.SendKeys]::SendWait('^a^c')
      Start-Sleep -Milliseconds 200
      $lu = Get-Clipboard -Raw
      if ($lu -eq $b) { break }
    }
    if ($lu -ne $b) { throw "le nom du fichier n'a pas pu être saisi (lu : « $lu »)" }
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
