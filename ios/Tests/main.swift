import Foundation

let code = String(repeating: "_", count: 43)
let text = "applepi://pair?origin=https%3A%2F%2Fhost.ts.net%3A8443&code=" + code
let invite = Invite(text)!
let origin = invite.origin
precondition(origin.text == "https://host.ts.net:8443" && invite.code == code)
precondition(Invite(text + "&other") == nil && Invite(String(text.dropLast())) == nil)
for bad in ["http://host", "https://host@evil", "https://host/", "https://host?", "https://host#",
            "https://host:443", "https://host:65536", "https://host.", "https://127.1", "https://0x7f000001",
            "https://01.2.3.4", "https://host%2fother", "https://host\\evil", "https://host:0080"] {
    precondition(Origin(bad) == nil, bad)
}
precondition(Origin("https://100.64.0.1") != nil)
for bad in ["https://host.ts.net/", "https://host.ts.net.evil:8443/", "https://user@host.ts.net:8443/",
            "blob:https://host.ts.net:8443/", "http://host.ts.net:8443/"] {
    precondition(!origin.owns(URL(string: bad)), bad)
}
for path in ["/task/1?%6Eetwork=a", "/api/foo", "/agent/../api", "/task/%2E%2e/api"] {
    precondition(origin.route(URL(string: origin.text + path)) == "/", path)
}
precondition(origin.route(URL(string: origin.text + "/task/1?q=2#code=test")) == "/task/1?q=2")
