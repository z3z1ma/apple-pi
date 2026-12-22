use axum::http::HeaderMap;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use subtle::ConstantTimeEq;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    kind: String,
    peers: Vec<Credential>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Credential {
    id: String,
    owner: String,
    host: String,
    user: String,
    token: String,
}

// Field order is part of the wire format: hash JSON.stringify([publicPeer, token]).
#[derive(Clone, Serialize)]
pub struct Peer {
    pub id: String,
    owner: String,
    host: String,
    user: String,
}

pub struct Registry(HashMap<String, (Peer, String)>);

fn valid_label(value: &str) -> bool {
    let trimmed = value.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    !value.is_empty()
        && value == trimmed
        && value.encode_utf16().count() <= 256
        && !value.contains(char::is_control)
}

fn valid_ascii(value: &str, allowed: &[u8]) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || allowed.contains(&b))
}

impl Registry {
    pub fn parse(bytes: &[u8]) -> Option<Self> {
        let config: Config = serde_json::from_slice(bytes).ok()?;
        if config.kind != "hub" || config.peers.len() > 1024 {
            return None;
        }
        let mut tokens = HashSet::new();
        let mut machines = HashSet::new();
        let mut registry = HashMap::new();
        for Credential {
            id,
            owner,
            host,
            user,
            token,
        } in config.peers
        {
            if !(1..=64).contains(&id.len())
                || !valid_ascii(&id, b"_-")
                || !(43..=256).contains(&token.len())
                || !valid_ascii(&token, b"_+/=.-")
                || ![&owner, &host, &user].into_iter().all(|s| valid_label(s))
                || !machines.insert((host.clone(), user.clone()))
                || registry.contains_key(&id)
            {
                return None;
            }
            let peer = Peer {
                id,
                owner,
                host,
                user,
            };
            let key = serde_json::to_vec(&(&peer, &token)).ok()?;
            if !tokens.insert(token) {
                return None;
            }
            let digest = URL_SAFE_NO_PAD.encode(Sha256::digest(key));
            registry.insert(peer.id.clone(), (peer, format!("Bearer {digest}")));
        }
        Some(Self(registry))
    }

    // The digest binds the entire public tuple, not just the peer ID.
    pub fn unchanged(&self, next: &Self, id: &str) -> bool {
        self.0
            .get(id)
            .zip(next.0.get(id))
            .is_some_and(|(a, b)| a.1 == b.1)
    }

    pub fn authenticate(&self, headers: &HeaderMap) -> Option<Peer> {
        if headers.contains_key("origin") {
            return None;
        }
        let single = |key| {
            let mut values = headers.get_all(key).iter();
            let value = values.next()?;
            values.next().is_none().then_some(value)
        };
        let id = single("x-apple-pi-peer")?.to_str().ok()?;
        let (peer, expected) = self.0.get(id)?;
        let supplied = single("authorization")?.as_bytes();
        bool::from(expected.as_bytes().ct_eq(supplied)).then(|| peer.clone())
    }
}
