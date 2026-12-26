# Linking a device

- **Linking is switched off.** On a normal AEGIS server you will not find these buttons. Nobody outside the project has reviewed the design yet ([why that matters](MULTIDEVICE_THREAT_MODEL.md)).
- AEGIS is an educational project and has not been audited.

## In short

1. On your **first device**, open **Security** and choose **Link a device**, then **Show the code**.
2. On the **new device**, open the same site and choose **Link this browser to an account you have**. Scan or type the code.
3. The new device shows a **number with 20 digits**. Type it on the first device and choose **Link this device**.
4. Wait until the first device says **The device is linked**. Before that, it is not.

The first device is the browser in which you created the account. Only that one can add and remove others.

## Two rules that protect you

> **Only link a device of your own that is in front of you.** Nobody else ever needs your code or your number: no friend, no support, no administrator. Whoever asks wants your account.

> **The number must come from your own device's screen.** If your device shows no number, someone else was faster. Choose **It is different**.

## Step by step

### 1. Show the code

If you have a passphrase, AEGIS asks for it. Then you see a QR code and the same code as text, 32 letters and digits. It works **once**, for **five minutes**. A new code ends the old one.

AEGIS never sends you a link for this. If you get one, it is not from AEGIS.

### 2. Enter it on the new device

- **Type or paste it.** Small letters, spaces and dashes do not matter.
- **Or scan it** with **Scan with the camera**. You see this button only if your browser can read QR codes. Firefox, Safari, and Chrome on Windows cannot.
- **Use AEGIS to scan, not the camera app of the phone.** That one only shows you the text.

The camera picture stays on your device, and the camera goes off as soon as the code was read. **Scanning alone links nothing.**

### 3. Type the number

The new device makes its own keys, and both devices calculate the number from them. If someone changed something on the way, or another device used your code, the numbers differ.

You type it, instead of pressing "they are the same", because people agree to that too easily. After three wrong numbers, linking ends and the new device gets nothing.

### 4. Wait for the end

Your first device signs a new list of your devices. The new device checks the signature, logs in, and answers with its own key. Only then does your first device say that it is linked.

## What a linked device can do

- **It gets and sends every message from then on,** also in groups. What you write, read, edit or delete on one device shows on the others.
- **Earlier chats** come only if you choose **Copy my chats to it** when you confirm the number. Files and disappearing messages are not copied. If you choose nothing, the new device starts empty.
- **Only the first device** can link and remove devices, manage groups, make a recovery file and delete the account.
- **To contacts with an old version of AEGIS,** only the first device can write. Their messages still arrive on all devices.
- **Each device keeps its own** passphrase, settings, archived and muted chats, and marks for compared contacts.
- **Open the first device at least once a month.** After 45 days without it, contacts stop writing to the linked ones.

## If something goes wrong

| You see                                              | What it means, and what to do                                                                                                    |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **The code no longer works**                         | Five minutes are over, someone cancelled, or the server restarted. Start again with a new code                                   |
| **Another device has used this code already**        | If you did not enter it twice yourself, choose **It is different** on the first device                                           |
| **That is another number**                           | Look for a typing mistake. If there is none, choose **It is different**. Someone may have seen the code                          |
| **No connection. The app keeps trying**              | Leave both pages open. It goes on by itself                                                                                      |
| You closed the page of the **new** device            | Open it again before the five minutes are over. It goes on where it was                                                          |
| You closed the page of the **first** device          | Before you typed the number, everything was cancelled. After that, look at the list of devices                                   |
| **Never finished linking** in the list               | The device was added but never answered. Choose **Remove**, then start again                                                     |
| **Something in the answer is not genuine**           | A message was changed or false. Nothing was accepted. If it happens again, do not use this server for linking                    |
| **The server has a wrong list of your devices**      | The server showed a list that is old, changed or not signed by you. It was ignored. Do not link devices there until you know why |
| **A device joined your account,** and it was not you | Go to your first device and remove it. Then check who can use that browser                                                       |

You can cancel on both devices until you have confirmed the number. After that, remove the device instead.

## Your list of devices

Under **Security**, the first device lists every device with an ID, when it was linked, and whether it is connected. The linked browser shows the same ID, so you can tell two devices apart.

**Remove** logs a device out at once, and it can never log in again with these keys. **It deletes nothing on that device.** What it already has, it keeps. If you want to use it again, link it as a new one.

**Delete the keys here,** on the linked browser, does the opposite: it empties that browser, but the device stays on your list until you remove it on the first one.

**Contacts stop writing to a removed device** as soon as they know your new list, at the latest with the next message that they send. Nothing that was sent after that reaches it.

## If you lose the first device

Make a **recovery file** while you still have it: on the first device, open **Security** and choose **Make a recovery file**. AEGIS shows a code once. **Keep the file and the code in different places.** Whoever has both can take over your account.

1. Open AEGIS in a new browser and choose **Recover an account with a file**.
2. Choose the file and enter the code. This browser becomes your first device, and all others are removed.
3. **Your safety numbers are new.** Contacts are warned, and should compare them with you again. Groups have to invite you again.
4. Your chats come back only from a backup.

**Without the file,** linked devices go on for a while, but nobody can add or remove devices, and after 45 days contacts stop writing to them. Then you need a new account.

## What the server learns

It sees that you link a device, when, how many devices you have, and when each is used. It never sees the code, the number or a private key. **Private keys never move:** each device makes its own.

## For operators

The setting is `devicesPerUser` in [config.ts](../apps/server/src/config.ts), and it is `1`. There is no environment variable for it, on purpose. **Do not raise it on a real server** before someone independent has reviewed the design and the code.

To try it on your own computer with an empty database, run this in `apps/web` after `npm run build`:

```powershell
$env:SERVER_PORT='3101'; $env:DATABASE_PATH="$env:TEMP\aegis-linking.db"; $env:DEVICES_PER_USER='3'; node e2e/server.ts
```

This is the server of the browser tests. **It deletes the database at that path when it starts.** Open `http://localhost:3101` in two different browsers, or in a normal and a private window.
