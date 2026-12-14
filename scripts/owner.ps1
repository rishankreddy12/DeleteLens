$ErrorActionPreference='Stop'
. "$PSScriptRoot\credentials.ps1"
Add-Type -AssemblyName System.Windows.Forms
$path=Join-Path $env:LOCALAPPDATA 'DeleteLens\Owner\owner.dpapi'
if(!(Test-Path $path)){
 [void][Windows.Forms.MessageBox]::Show('Start DeleteLens from this Windows account first.','DeleteLens')
 exit 1
}
$window=New-Object Windows.Forms.Form
$window.Text='DeleteLens owner credentials'
$window.StartPosition='CenterScreen'
$window.AutoScaleMode='Dpi'
$window.ClientSize=New-Object Drawing.Size(440,150)
$window.FormBorderStyle='FixedDialog'
$window.MaximizeBox=$false
$title=New-Object Windows.Forms.Label
$title.Text='Username    owner               Select the password and press Ctrl+C.'
$title.SetBounds(20,18,404,28)
$field=New-Object Windows.Forms.TextBox
$field.ReadOnly=$true
$field.UseSystemPasswordChar=$true
$field.Text=Read-LensSecret $path
$field.SetBounds(20,52,397,30)
$show=New-Object Windows.Forms.CheckBox
$show.Text='Reveal password'
$show.SetBounds(20,90,165,36)
$show.Add_CheckedChanged({$field.UseSystemPasswordChar=!$show.Checked})
$done=New-Object Windows.Forms.Button
$done.Text='Close'
$done.SetBounds(300,90,116,36)
$done.Add_Click({$window.Close()})
$window.Controls.AddRange(@($title,$field,$show,$done))
$window.Add_Shown({$field.Focus();$field.SelectAll()})
$timer=New-Object Windows.Forms.Timer
$timer.Interval=60000
$timer.Add_Tick({$window.Close()})
$timer.Start()
try{[void]$window.ShowDialog()}finally{$timer.Dispose();$field.Clear();$window.Dispose()}

