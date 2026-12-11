# Synchronise le dossier base-photos-plats (PC de la direction) avec la Bibliothèque photos du back-office Zedeka.
# - Envoie les fiches (nom du plat, description, source, licence) et les photos HD (images-hd), avec leur vignette.
#   Seules les photos nouvelles ou changées partent (empreinte MD5).
# - Récupère les descriptions corrigées dans l'admin dans descriptions-backoffice.json (base.json n'est pas réécrit).
# Copie de ce fichier : base-photos-plats\outils\synchroniser.ps1. Lancement : clic droit > « Exécuter avec PowerShell »,
# ou : powershell -ExecutionPolicy Bypass -File outils\synchroniser.ps1
# La clé se trouve dans Admin > Bibliothèque photos > « Afficher la clé de synchronisation ». Elle est gardée dans
# outils\cle-synchro.txt après la première fois.

param(
  [string]$Endpoint = "https://zedeka.poinderecharge.com/api/photo-library-sync",
  [string]$Key = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$keyFile = Join-Path $PSScriptRoot "cle-synchro.txt"
if (-not $Key) {
  if (Test-Path $keyFile) { $Key = (Get-Content $keyFile -Raw).Trim() }
  else {
    $Key = (Read-Host "Collez la clé de synchronisation (Admin > Bibliothèque photos)").Trim()
    Set-Content -Path $keyFile -Value $Key -Encoding ASCII
  }
}
$headers = @{ "X-Library-Key" = $Key }
Add-Type -AssemblyName System.Drawing

function Send-Json($url, $object) {
  $json = $object | ConvertTo-Json -Depth 4 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  Invoke-RestMethod -Method Put -Uri $url -Headers $headers -ContentType "application/json; charset=utf-8" -Body $bytes | Out-Null
}

function New-Thumb($source, $target) {
  $img = [System.Drawing.Image]::FromFile($source)
  try {
    $w = 480; $h = [int]($img.Height * 480 / $img.Width)
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($img, 0, 0, $w, $h)
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
    $params = New-Object System.Drawing.Imaging.EncoderParameters 1
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 80L
    $bmp.Save($target, $codec, $params)
    $g.Dispose(); $bmp.Dispose()
  } finally { $img.Dispose() }
}

Write-Host "Lecture de base.json…"
$base = Get-Content (Join-Path $root "base.json") -Raw -Encoding UTF8 | ConvertFrom-Json
# Une fiche par photo : le premier plat qui l'utilise donne le nom et la description.
$fiches = @{}
foreach ($p in $base.produits) {
  foreach ($im in @($p.images)) {
    if (-not $im.fichier) { continue }
    $parts = $im.fichier -split "/"
    if ($parts.Count -lt 3) { continue }
    $slug = "$($parts[1])/$([System.IO.Path]::GetFileNameWithoutExtension($parts[-1]))"
    if ($fiches.ContainsKey($slug)) { continue }
    $credit = @($im.auteur, $im.source) | Where-Object { $_ } | Select-Object -Unique
    $fiches[$slug] = [ordered]@{
      name        = "$($p.nom)".Substring(0, [Math]::Min(160, "$($p.nom)".Length))
      description = if ($p.description) { "$($p.description)".Substring(0, [Math]::Min(600, "$($p.description)".Length)) } else { $null }
      category    = $p.categorie
      restaurant  = $p.restaurant
      licence     = $im.licence
      credit      = ($credit -join " · ")
      sourceUrl   = $im.lien
    }
  }
}

Write-Host "État de la bibliothèque en ligne…"
$state = Invoke-RestMethod -Uri $Endpoint -Headers $headers
$online = @{}
foreach ($i in $state.items) { $online[$i.slug] = $i }

$hd = Join-Path $root "images-hd"
$files = Get-ChildItem $hd -Recurse -Filter *.jpg
$tmp = Join-Path $env:TEMP "zedeka-vignette.jpg"
$sent = 0; $skipped = 0; $errors = 0; $n = 0
foreach ($f in $files) {
  $n++
  $slug = "$($f.Directory.Name)/$($f.BaseName)"
  if ($slug -notmatch '^(commons|wikidata|zedeka|tiktok|import)/[A-Za-z0-9._-]{1,120}$') { continue }
  $hash = (Get-FileHash $f.FullName -Algorithm MD5).Hash.ToLower()
  $known = $online[$slug]
  if ($known -and $known.hash -eq $hash -and $known.hasThumb) { $skipped++; continue }
  $fiche = $fiches[$slug]
  if (-not $fiche) { $fiche = [ordered]@{ name = $f.BaseName } }
  if (-not "$($fiche.name)".Trim()) { $fiche.name = $f.BaseName }
  $q = [uri]::EscapeDataString($slug)
  try {
    Send-Json "$($Endpoint)/item?slug=$q" $fiche
    Invoke-RestMethod -Method Put -Uri "$($Endpoint)/image?slug=$q&hash=$hash" -Headers $headers -ContentType "image/jpeg" -InFile $f.FullName | Out-Null
    New-Thumb $f.FullName $tmp
    Invoke-RestMethod -Method Put -Uri "$($Endpoint)/image?slug=$q&size=thumb" -Headers $headers -ContentType "image/jpeg" -InFile $tmp | Out-Null
    $sent++
  } catch {
    $errors++
    Write-Warning "$slug : $($_.Exception.Message)"
  }
  if ($n % 50 -eq 0) { Write-Host "$n / $($files.Count) vues, $sent envoyées, $skipped déjà à jour" }
}

# Fiches dont seule la description a changé sur le PC (photo identique) : renvoi de la fiche seule.
foreach ($slug in $fiches.Keys) {
  $known = $online[$slug]
  if (-not $known -or $known.editedAt) { continue }
  $fiche = $fiches[$slug]
  if ($known.name -ne $fiche.name -or "$($known.description)" -ne "$($fiche.description)") {
    try { Send-Json "$($Endpoint)/item?slug=$([uri]::EscapeDataString($slug))" $fiche; $sent++ } catch { $errors++ }
  }
}

Write-Host "Descriptions corrigées dans le back-office…"
$state = Invoke-RestMethod -Uri $Endpoint -Headers $headers
$edited = [ordered]@{}
foreach ($i in $state.items | Where-Object { $_.editedAt } | Sort-Object slug) {
  $edited[$i.slug] = [ordered]@{ nom = $i.name; description = $i.description; categorie = $i.category; corrige_par = $i.editedBy; corrige_le = $i.editedAt; sur_la_carte = $i.onMenu }
}
$out = $edited | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $root "descriptions-backoffice.json"), $out, (New-Object System.Text.UTF8Encoding $false))

Write-Host ""
Write-Host "Terminé : $sent envoyées, $skipped déjà à jour, $errors erreurs. $($edited.Count) descriptions corrigées dans le back-office (descriptions-backoffice.json)."
if ($Host.Name -eq "ConsoleHost") { Read-Host "Appuyez sur Entrée pour fermer" | Out-Null }
