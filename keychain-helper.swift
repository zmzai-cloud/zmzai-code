import Foundation
import Security

let args = CommandLine.arguments
guard args.count == 3 else { exit(2) }
let action = args[1], service = args[2]
let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "muzhi-session"]
var status: OSStatus = errSecSuccess
switch action {
case "get":
    var q = query
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    status = SecItemCopyMatching(q as CFDictionary, &result)
    if status == errSecItemNotFound { exit(0) }
    if status == errSecSuccess, let data = result as? Data { FileHandle.standardOutput.write(data) }
case "set":
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty, data.count < 8192 else { exit(2) }
    status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if status == errSecItemNotFound {
        var item = query
        item[kSecValueData as String] = data
        status = SecItemAdd(item as CFDictionary, nil)
    }
case "delete":
    status = SecItemDelete(query as CFDictionary)
    if status == errSecItemNotFound { exit(0) }
default: exit(2)
}
if status != errSecSuccess {
    FileHandle.standardError.write(Data("Keychain error: \(status)\n".utf8))
    exit(1)
}
