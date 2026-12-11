' Menjalankan Multi Upload di latar belakang (tanpa jendela). Catatan aplikasi masuk ke data\app.log.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node server.js >> data\app.log 2>&1", 0, False
