$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$out = 'D:\App\Download\Lyra\website\_shots'
New-Item -ItemType Directory -Force $out | Out-Null
function Shot($name, $obj, $ms) {
  $j = [uri]::EscapeDataString(($obj | ConvertTo-Json -Compress))
  $url = "file:///D:/App/Download/Lyra/website/_t_scene.html#$j"
  & $chrome --headless=new --disable-gpu --allow-file-access-from-files --hide-scrollbars --window-size=660,520 --virtual-time-budget=$ms --screenshot="$out\$name.png" $url 2>&1 | Out-Null
  "$name : " + (Test-Path "$out\$name.png")
}
Shot 'approval' @{ type='approval-look' } 5000
Shot 'allow' @{ type='approval-look'; clicks=@(@{ sel='.ap-btn.primary'; at=2500 }) } 9000
Shot 'web' @{ type='search-look'; kind='web' } 6000
Shot 'yt' @{ type='search-look'; kind='yt' } 6000
Shot 'watch' @{ type='watch-look' } 7000
Shot 'shazam' @{ type='shazam-look' } 8000

