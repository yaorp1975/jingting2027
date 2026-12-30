Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$outDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sizes = @(256, 128, 48, 32, 16)
$pngs = New-Object System.Collections.ArrayList

foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap($s, $s)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $r = [single]($s * 0.23)
  $d = [single]($r * 2)
  $rect = New-Object System.Drawing.RectangleF(0, 0, $s, $s)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc([single]0, [single]0, $d, $d, [single]180, [single]90)
  $path.AddArc([single]($s - $d), [single]0, $d, $d, [single]270, [single]90)
  $path.AddArc([single]($s - $d), [single]($s - $d), $d, $d, [single]0, [single]90)
  $path.AddArc([single]0, [single]($s - $d), $d, $d, [single]90, [single]90)
  $path.CloseFigure()

  $c1 = [System.Drawing.Color]::FromArgb(255, 108, 198, 250)
  $c2 = [System.Drawing.Color]::FromArgb(255, 42, 118, 196)
  $c3 = [System.Drawing.Color]::FromArgb(255, 8, 42, 90)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c3, [single]70)
  $blend = New-Object System.Drawing.Drawing2D.ColorBlend(3)
  $blend.Colors = @($c1, $c2, $c3)
  $blend.Positions = @([single]0.0, [single]0.5, [single]1.0)
  $brush.InterpolationColors = $blend
  $g.FillPath($brush, $path)

  # glossy top highlight clipped to the rounded shape
  $state = $g.Save()
  $g.SetClip($path, [System.Drawing.Drawing2D.CombineMode]::Intersect)
  $gr = New-Object System.Drawing.RectangleF(0, [single](-$s * 0.52), [single]$s, [single]($s * 1.02))
  $ga = [System.Drawing.Color]::FromArgb(120, 255, 255, 255)
  $gb = [System.Drawing.Color]::FromArgb(0, 255, 255, 255)
  $gbrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($gr, $ga, $gb, [single]90)
  $g.FillEllipse($gbrush, $gr)
  $g.Restore($state)

  # border
  $penW = [single][Math]::Max(1.0, $s * 0.028)
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(150, 210, 240, 255), $penW)
  $inset = [single]($penW / 2)
  $brect = New-Object System.Drawing.RectangleF($inset, $inset, [single]($s - $penW), [single]($s - $penW))
  $g.DrawPath($pen, $path)

  # music note glyph
  $note = [string][char]0x266B
  $fontSize = [single]($s * 0.50)
  $font = New-Object System.Drawing.Font('Segoe UI Symbol', $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = [System.Drawing.StringAlignment]::Center
  $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
  $tRect = New-Object System.Drawing.RectangleF(0, [single](-$s * 0.015), [single]$s, [single]$s)
  $shadowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(110, 0, 22, 55))
  $sRect = New-Object System.Drawing.RectangleF([single]($s * 0.012), [single]([Math]::Max(1.0, $s * 0.028) - $s * 0.015), [single]$s, [single]$s)
  $g.DrawString($note, $font, $shadowBrush, $sRect, $sf)
  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 246, 252, 255))
  $g.DrawString($note, $font, $white, $tRect, $sf)

  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  [void]$pngs.Add($ms.ToArray())
  if ($s -eq 256) { [System.IO.File]::WriteAllBytes((Join-Path $outDir 'icon.png'), $ms.ToArray()) }
  $bmp.Dispose()
}

$out = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($out)
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $bytes = [byte[]]$pngs[$i]
  if ($sz -ge 256) { $bw.Write([byte]0) } else { $bw.Write([byte]$sz) }
  if ($sz -ge 256) { $bw.Write([byte]0) } else { $bw.Write([byte]$sz) }
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]32)
  $bw.Write([uint32]$bytes.Length)
  $bw.Write([uint32]$offset)
  $offset += $bytes.Length
}
foreach ($bytes in $pngs) { $bw.Write([byte[]]$bytes) }
$bw.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $outDir 'icon.ico'), $out.ToArray())
Write-Output ("icon.ico written: " + (Join-Path $outDir 'icon.ico'))
