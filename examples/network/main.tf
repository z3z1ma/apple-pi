terraform {
  required_version = ">= 1.3"
}

variable "peers" {
  description = "One installation per stable peer ID. Never recycle IDs."
  type = map(object({
    owner = string
    host  = string
    user  = string
    url   = optional(string)
  }))
  nullable = false
}

variable "relay_url" {
  description = "Default relay endpoint for peers without a URL override."
  type        = string
  default     = "ws://127.0.0.1:5740"
  nullable    = false
}

output "team" {
  value = {
    url = var.relay_url
    peers = [for id, peer in var.peers : merge(
      { id = id, owner = peer.owner, host = peer.host, user = peer.user },
      peer.url == null ? {} : { url = peer.url }
    )]
  }
}
