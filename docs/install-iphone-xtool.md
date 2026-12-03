# Install KILN on an iPhone with xtool

The December 3 test build is KILN 1.0.0 (build 2). Use `builds/ios/KILN-iPhone-2026-12-03.ipa` with xtool. It signs the app for your phone during installation. The companion `KILN-iPhone-2026-12-03-signed.ipa` contains the signature for the original test iPhone. Its provisioning profile expires on December 10, 2026. Keep the first IPA for future refreshes. The builds folder is excluded from Git, so copy the IPA if you use another PC.

## Install from this Windows PC

This is the USB setup that installed build 2. Windows runs **Apple Devices** and Ubuntu runs **xtool**. The repository helper connects xtool to Apple Devices using the Windows Python launcher (`py.exe`).

1. Connect the iPhone with a USB data cable and unlock it. Open **Apple Devices** from the Windows Start menu. Wait for the iPhone to appear and accept **Trust** on the phone if prompted.
2. If you previously attached the iPhone to WSL, check `usbipd list` in PowerShell. For an Apple device marked **Attached**, run `usbipd detach --busid 1-2`, substituting its current BUSID. Apple Devices should now see it.
3. Open PowerShell in the KILN repository folder and enter `wsl -d Ubuntu`. Run these commands in the resulting Ubuntu shell.

   ```bash
   xtool auth status
   python3 scripts/xtool-apple-devices.py devices --usb --no-wait
   python3 scripts/xtool-apple-devices.py install --usb builds/ios/KILN-iPhone-2026-12-03.ipa
   ```

4. Wait for **Successfully installed!**, then open KILN using the steps below. If xtool is signed out, run `xtool auth login` in Ubuntu and retry. Use the same Apple team when refreshing an existing installation. If several phones appear, add `--udid YOUR_DEVICE_ID` after `install --usb`.

## If you use USB directly in Ubuntu

1. Plug the iPhone into the PC with a USB data cable and unlock it. Tap **Trust** if the phone asks whether to trust this computer.
2. Open PowerShell in the KILN repository folder. Start Ubuntu with `wsl -d Ubuntu` and leave that window open. In a second PowerShell window run `usbipd list`. Find **Apple Mobile Device** and copy its current BUSID.
3. In PowerShell, set the bus ID. Replace `1-2` below with the value you just found.

   ```powershell
   $busId = '1-2'
   ```

4. If the Apple device says **Not shared**, run `usbipd bind --busid $busId` in an administrator PowerShell window with the same variable set. If it says **Shared**, run the command below in your regular PowerShell window. **Attached** means you can proceed to installation.

   ```powershell
   usbipd attach --wsl Ubuntu --busid $busId
   ```

This PC already has Ubuntu, usbipd and xtool. For another Windows PC, follow the [xtool Linux/Windows setup](https://xtool.sh/documentation/xtool/installation-linux/) and [Microsoft's USB setup for WSL](https://learn.microsoft.com/en-us/windows/wsl/connect-usb).

Run these commands in **Ubuntu**, from the repository root. Check that the first command shows your iPhone.

```bash
xtool devices --usb --no-wait
xtool auth status
xtool install --usb builds/ios/KILN-iPhone-2026-12-03.ipa
```

If xtool reports that you are signed out, run `xtool auth login` in Ubuntu, complete the prompts there, then retry. If the phone never appears, unlock it, run `idevicepair pair` in Ubuntu, accept the trust prompt on the phone, and check the device list again.

If the transfer stalls after **Connecting**, check `usbipd list` in PowerShell. **Persisted** means Windows remembers the phone but cannot currently see it. Reconnect the cable, unlock the phone, attach its current BUSID again, and repeat the install.

## Open and check the app

1. Tap the orange **KILN** icon. If you see **Untrusted Developer**, note the Apple account shown in the alert and dismiss it.
2. Open **Settings → General → VPN & Device Management**. Under **Developer App**, tap the matching Apple developer account. Look for KILN in its list, tap **Trust** or **Allow & Restart** if offered, and follow the onscreen prompts. Keep the phone online during verification. If iOS separately asks for Developer Mode, use **Settings → Privacy & Security → Developer Mode**. Open KILN again and check that the splash screen gives way to sign-in or your workspace. [Apple's developer trust instructions](https://support.apple.com/en-ie/118254)
3. Open the language picker on sign-in or in Settings. Switch between **English** and **Español**, check that the labels change, then restore your preferred language. Close and reopen KILN to check that the choice persists.
4. Unplug the phone when finished. If you used USB directly in Ubuntu, you can also return it to Windows with `usbipd detach --busid $busId` in PowerShell.

If iOS later reports **KILN is no longer available**, reconnect the phone and repeat the install with a valid signing account. Keep the existing app installed when refreshing it so local settings and data can carry over.
