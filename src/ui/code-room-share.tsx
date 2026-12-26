import { useId, useState } from "react";
import type { RoomAction, RoomEntry } from "../core/code-room.ts";
import type { NetworkDirectory, Peer } from "../core/network.ts";
import { ask } from "./controls.tsx";
import { machineName } from "./remote-directory.tsx";
import { identity, invitationList, peerKey } from "./code-room-selection.ts";

type Sharing = { directory: NetworkDirectory; act: (action: RoomAction) => Promise<void> };

export function Machine({ peer }: { peer: Peer }) {
  return (
    <span className="room-machine">
      <strong>
        <bdi>{peer.owner}</bdi>
      </strong>
      <code>
        <bdi>{machineName(peer)}</bdi>
      </code>
      <code>
        ID: <bdi>{peer.id}</bdi>
      </code>
    </span>
  );
}

function InvitationRows({
  list,
  selected,
  select,
  review,
}: {
  list: ReturnType<typeof invitationList>;
  selected: Peer[];
  select: (value: Peer[]) => void;
  review: boolean;
}) {
  const { stale, matches, limit } = list;
  const checked = new Set(selected.map(peerKey));
  const rows = review ? selected : [...stale, ...matches];
  return (
    <div className="room-machine-list" role="group" aria-label="Machines to invite">
      {rows.map((peer) => {
        const key = peerKey(peer);
        const included = checked.has(key);
        return (
          <label key={key}>
            <input
              type="checkbox"
              checked={included}
              disabled={!included && selected.length >= limit}
              onChange={() => select(included ? selected.filter((item) => peerKey(item) !== key) : [...selected, peer])}
            />
            <Machine peer={peer} />
            {stale.includes(peer) && <span>Unavailable</span>}
          </label>
        );
      })}
      {!rows.length && <p>No matches. Try another name or ID.</p>}
    </div>
  );
}

function Invitations({
  directory,
  invited,
  start,
  scope,
}: {
  scope: string;
  directory: NetworkDirectory;
  invited?: Peer[];
  start: (peers: Peer[]) => Promise<void>;
}) {
  const [selected, select] = useState<Peer[]>([]);
  const [search, filter] = useState("");
  const [review, showSelected] = useState(false);
  const list = invitationList(directory, invited ?? [], selected, search);
  const { total, stale, limit } = list;
  function change(peers: Peer[]) {
    if (!peers.length) showSelected(false);
    select(peers);
  }
  if (!limit) return <p>Invitation limit reached. Revoke an invite to make room for another machine.</p>;
  if (!total && !selected.length) return <p>{emptyMessage(directory.online, !!invited)}</p>;
  return (
    <div className="room-invites">
      <InvitationFilter
        list={list}
        count={selected.length}
        clear={() => change([])}
        search={search}
        filter={filter}
        review={review}
        showSelected={showSelected}
      />
      <InvitationRows list={list} selected={selected} select={change} review={review} />
      {!!stale.length && <p role="alert">Remove unavailable machines or wait for them to reconnect.</p>}
      <div className="room-commit">
        <p>
          <strong>{scope}</strong> · {selected.length} {selected.length === 1 ? "machine" : "machines"}
        </p>
        <button className="btn primary" disabled={!selected.length || !!stale.length} onClick={() => start(selected)}>
          {invited ? "Invite" : "Start and invite"}
        </button>
      </div>
    </div>
  );
}

function invitationStatus(
  { limit, total, matches }: ReturnType<typeof invitationList>,
  count: number,
  search: string,
  review: boolean,
) {
  const selected = `${count} selected${total > limit ? ` of ${limit} max` : ""}`;
  if (review) return selected;
  if (!search) return `${selected} · ${total} available`;
  return `${selected} · ${matches.length} ${matches.length === 1 ? "match" : "matches"}`;
}

function InvitationFilter({
  list,
  count,
  clear,
  search,
  filter,
  review,
  showSelected,
}: {
  list: ReturnType<typeof invitationList>;
  count: number;
  clear: () => void;
  search: string;
  filter: (value: string) => void;
  review: boolean;
  showSelected: (value: boolean) => void;
}) {
  const searchable = list.total > 5 || !!search || review;
  return (
    <>
      <div className="room-control-row">
        <span role="status">{invitationStatus(list, count, search, review)}</span>
        {count > 0 && (
          <>
            {searchable && (
              <button className="link" onClick={() => showSelected(!review)}>
                {review ? "Back to list" : "Show selected"}
              </button>
            )}
            <button className="link" onClick={clear} aria-label="Clear selection">
              Clear
            </button>
          </>
        )}
      </div>
      {searchable && !review && (
        <div className="room-control-row">
          <input
            type="text"
            aria-label="Find machines"
            placeholder="Find by owner, machine or ID…"
            value={search}
            onChange={(event) => filter(event.currentTarget.value)}
          />
          {search && (
            <button className="link" onClick={() => filter("")}>
              Clear search
            </button>
          )}
        </div>
      )}
    </>
  );
}

function emptyMessage(online: boolean, managing: boolean) {
  if (!online) return "Reconnect to the network to invite machines.";
  return managing ? "No other machines available to invite." : "Connect another machine to invite it.";
}

function Choice({
  label,
  options,
  second,
  choose,
  disabled,
}: {
  label: string;
  options: [string, string];
  second: boolean;
  choose: (value: boolean) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <div className="room-choice" role="radiogroup" aria-label={label}>
      {options.map((option, i) => (
        <label key={option}>
          <input
            name={name}
            type="radio"
            checked={second === !!i}
            disabled={!i && disabled}
            onChange={() => choose(!!i)}
          />
          {option}
        </label>
      ))}
    </div>
  );
}

function Disclosure({ repository }: { repository: boolean }) {
  return (
    <div className="room-disclosure">
      <p>
        Participants and their authorized agents can <strong>read and edit</strong>{" "}
        {repository ? "drafts across the repository" : "every file you share, including files added later"}. Check for
        secrets. Revoking access won’t erase copies.
      </p>
      {repository && (
        <>
          <p>
            All regular Git-tracked paths are visible. Files load from disk on demand, including uncommitted changes and
            new contents after branch switches.
          </p>
          <details>
            <summary>Which files can open?</summary>
            <p>
              Paths are fixed at session start. Only text files up to 128K UTF-16 units with consistent line endings can
              open.
            </p>
          </details>
        </>
      )}
    </div>
  );
}

const publicAccess = "Anyone on the network can join without an invitation, including machines that connect later.";

export function StartAudience({
  directory,
  scope,
  start,
}: {
  directory: NetworkDirectory;
  scope: string;
  start: (open: boolean, peers: Peer[]) => Promise<void>;
}) {
  const [open, publish] = useState(false);
  return (
    <>
      <h3>Who can join</h3>
      <Choice label="Who can join" options={["Invite only", "Everyone on network"]} second={open} choose={publish} />
      {open && (
        <>
          <p>{publicAccess}</p>
          {!directory.online && <p>You’re offline. Sharing begins if you reconnect before the session expires.</p>}
          <div className="room-commit">
            <p>
              <strong>{scope}</strong> · Everyone on network
            </p>
            <button className="btn primary" onClick={() => start(true, [])}>
              Start open session
            </button>
          </div>
        </>
      )}
      <div hidden={open}>
        <Invitations directory={directory} scope={scope} start={(peers) => start(false, peers)} />
      </div>
    </>
  );
}

export function Start({
  active,
  available,
  root,
  directory,
  act,
}: Sharing & { active: string | null; available: string[]; root: string }) {
  const [repository, share] = useState(!active);
  const canShare = active && available.includes(active);
  const start = (open: boolean, peers: Peer[]) =>
    act({ type: "create", repository, open, peers, ...(!repository && active ? { path: active } : {}) });
  return (
    <section>
      <h3>Start a session</h3>
      <Choice
        label="Session scope"
        options={["Current file", "Entire repository"]}
        second={repository}
        choose={share}
        disabled={!active}
      />
      <div className="room-scope">
        <code>
          <bdi>{root}</bdi>
        </code>
        {!repository && (
          <code>
            <bdi>{active}</bdi>
          </code>
        )}
      </div>
      {!repository && !canShare ? (
        <p>Choose a saved, conflict-free file with at most 128K UTF-16 units, or share the repository from disk.</p>
      ) : (
        <>
          <Disclosure repository={repository} />
          <StartAudience
            directory={directory}
            start={start}
            scope={repository ? "Entire repository" : "Current file"}
          />
        </>
      )}
    </section>
  );
}

export function HostAccess({ directory, current, act }: Sharing & { current: RoomEntry }) {
  return (
    <ManageAudience
      directory={directory}
      current={current}
      act={act}
      scope={current.repository ? "Entire repository" : "Shared files"}
      access="They and their authorized agents can read and edit all shared drafts."
      revocation="Revoking an invite cuts off the machine and its agents immediately. Their edits remain in the draft."
      disclosure={<Disclosure repository={!!current.repository} />}
    />
  );
}

export function ManageAudience({
  directory,
  current,
  act,
  scope,
  disclosure,
  access,
  revocation,
}: {
  directory: NetworkDirectory;
  current: RoomEntry;
  act: (action: Extract<RoomAction, { type: "invite" | "visibility" | "revoke" }>) => Promise<void>;
  scope: string;
  disclosure: React.ReactNode;
  access: string;
  revocation: string;
}) {
  const { open, invited } = current;
  async function change() {
    const allowed = open
      ? await ask(
          "Make this session invite-only?",
          "Only machines you explicitly invited will keep access. Everyone else will lose access immediately.",
          "Restrict access",
        )
      : await ask("Open this session to everyone?", `${publicAccess} ${access}`, "Allow everyone");
    if (allowed) await act({ type: "visibility", open: !open });
  }
  return (
    <section>
      <div className="room-control-row">
        <h3 className="room-control-item">{open ? "Everyone on network" : "Invite only"}</h3>
        <button className="btn" onClick={change}>
          {open ? "Make invite-only" : "Open to network"}
        </button>
      </div>
      {open && <p>{publicAccess} Make the session invite-only before revoking individual invites.</p>}
      {disclosure}
      {invited.length > 0 && (
        <>
          <h3>
            {open ? "Still invited if you restrict access" : "Invited machines"}{" "}
            <span className="count">{invited.length}</span>
          </h3>
          {!open && <p>{revocation}</p>}
          <div className="room-access-list">
            {invited.map((peer) => (
              <div key={peer.id} className="room-control-row" role="group" aria-label={machineName(peer)}>
                <Machine peer={peer} />
                {!open && (
                  <button className="btn small" onClick={() => act({ type: "revoke", peer: identity(peer) })}>
                    Revoke invite
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      {!open && (
        <>
          <h3>Invite machines</h3>
          <Invitations
            scope={scope}
            key={JSON.stringify(invited)}
            directory={directory}
            invited={invited}
            start={(peers) => act({ type: "invite", peers })}
          />
        </>
      )}
    </section>
  );
}
