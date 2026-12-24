# Preview a network on a shared Linux machine

Alex has a Mac and an account on `lab`. Sam has a separate account on `lab`.
**Peers with the same owner have full control of one another.** Keep peer IDs
stable and never reuse them. Protect the manifest from unauthorized edits.

Run from this directory with Terraform 1.3+ (or substitute `tofu` for `terraform`):

```sh
terraform init
terraform apply -var-file=terraform.tfvars.example
terraform output -json team > team.json
apple-pi network provision-users --host lab --manifest team.json --plan
```

Terraform only records local state and generates a credential-free manifest.
The preview should list `alex_lab` and `sam_lab` as local and `alex_mac` as
remote. It doesn't check accounts, install services or contact a relay.

The `.service` files show the default systemd **user** units. Without `--plan`,
the installer runs as root, enables lingering and starts the relay and local
hosts. It expects existing accounts (`apple-pi-relay`, `abut`, `sam`) with
separate homes and `/usr/local/bin/apple-pi` usable by each account.

The relay listens on loopback. Before deploying, replace the example `wss://`
URL with a secure WebSocket endpoint you route to that relay. The Mac isn't
enrolled automatically: deliver its invitation privately and verify the owner
and URL before joining. See `apple-pi network --help`. Keep the relay directory
and invitations out of source control.
