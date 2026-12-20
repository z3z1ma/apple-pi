# No providers, remote commands or credentials. Combine this with your own
# account provisioning or use as a standalone manifest generator.
# On a prepared systemd server, pipe `terraform output -json team` into
# `sudo -n /usr/local/bin/apple-pi network provision-users --manifest -`.
# Local devbox peers use the Linux login (box_user) and loopback even when
# laptops go through a public TLS proxy.
terraform {
  required_version = ">= 1.3"
}

variable "owners" {
  description = "Stable owner IDs keyed to their two OS account labels. Do not recycle IDs."
  type = map(object({
    laptop_user = optional(string)
    box_user    = optional(string)
  }))
  default = { alex = {}, sam = {} }
  validation {
    condition     = alltrue([for owner in keys(var.owners) : can(regex("^[A-Za-z0-9_][A-Za-z0-9_-]{0,56}$", owner))])
    error_message = "Each owner needs 1–57 ID characters (letters, digits, underscores or non-leading hyphens)."
  }
}

variable "relay_url" {
  description = "Laptop endpoint: use loopback for SSH, or a trusted wss:// origin."
  type        = string
  default     = "ws://127.0.0.1:5740"
}

output "team" {
  value = {
    url = var.relay_url
    peers = flatten([for owner, accounts in var.owners : [
      { id = "${owner}-laptop", owner = owner, host = "${owner}-laptop", user = coalesce(accounts.laptop_user, owner) },
      { id = "${owner}-box", owner = owner, host = "devbox", user = coalesce(accounts.box_user, owner), url = "ws://127.0.0.1:5740" }
    ]])
  }
}
