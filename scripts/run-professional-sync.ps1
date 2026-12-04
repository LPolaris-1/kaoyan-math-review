[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$NodePath,
    [Parameter(Mandatory = $true)][string]$ScriptPath,
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$VaultRoot,
    [Parameter(Mandatory = $true)][string]$CredentialPath
)

$ErrorActionPreference = 'Stop'
$tokenPointer = [IntPtr]::Zero
$tokenValue = $null
$secureToken = $null
$process = $null
$info = $null

try {
    Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
    foreach ($file in @($NodePath, $ScriptPath, $CredentialPath)) {
        if ($file -notmatch '^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)' -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw 'Invalid file path.'
        }
    }
    if ($VaultRoot -notmatch '^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)' -or -not (Test-Path -LiteralPath $VaultRoot -PathType Container)) {
        throw 'Invalid vault directory.'
    }
    $address = [Uri]$Url
    if (-not $address.IsAbsoluteUri -or $address.UserInfo -or $address.Query -or $address.Fragment -or
        -not ($address.Scheme -eq 'https' -or ($address.Scheme -eq 'http' -and $address.Host -in @('localhost', '127.0.0.1', '[::1]', '::1')))) {
        throw 'Invalid sync URL.'
    }
    $encrypted = [System.IO.File]::ReadAllText($CredentialPath).Trim()
    $secureToken = ConvertTo-SecureString -String $encrypted -ErrorAction Stop
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $tokenValue = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
    if ([string]::IsNullOrWhiteSpace($tokenValue) -or $tokenValue -match '[\r\n]') { throw 'Invalid credential.' }

    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $NodePath
    # Windows filenames cannot contain a double quote; the script path is one argument.
    $info.Arguments = '"' + $ScriptPath + '" --watch'
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $info.WorkingDirectory = [System.IO.Path]::GetDirectoryName($ScriptPath)
    $info.EnvironmentVariables['PROFESSIONAL_SYNC_URL'] = $address.AbsoluteUri
    $info.EnvironmentVariables['PROFESSIONAL_SYNC_ROOT'] = $VaultRoot
    $info.EnvironmentVariables['PROFESSIONAL_SYNC_TOKEN'] = $tokenValue
    $process = [System.Diagnostics.Process]::Start($info)
    if ($null -eq $process) { throw 'Could not start sync.' }
    $info.EnvironmentVariables.Remove('PROFESSIONAL_SYNC_TOKEN')
    $tokenValue = $null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
    $tokenPointer = [IntPtr]::Zero
    $secureToken.Dispose()
    $secureToken = $null
    $process.WaitForExit()
    exit $process.ExitCode
} catch {
    [Console]::Error.WriteLine('Professional sync startup failed; check configuration and current-user credential.')
    exit 1
} finally {
    if ($null -ne $info) { $info.EnvironmentVariables.Remove('PROFESSIONAL_SYNC_TOKEN') }
    $tokenValue = $null
    if ($tokenPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer) }
    if ($null -ne $secureToken) { $secureToken.Dispose() }
    if ($null -ne $process) { $process.Dispose() }
}
