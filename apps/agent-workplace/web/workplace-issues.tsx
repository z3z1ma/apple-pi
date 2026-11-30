import { useEffect, useRef, useState } from "react";
import type { IssueSummary, JiraTransition, IssueDetail as ReadIssueDetail } from "../src/integrations.js";
import type { WorldSnapshot } from "../src/world.js";
import { useOutsideWrite, type WriteState } from "./overlay/places/outside-write.js";
import { RichView } from "./overlay/places/rich-view.js";
import { AtlassianSignIn } from "./workplace-connections.js";
import { Select } from "./workplace-fields.js";
import { Icon } from "./workplace-icon.js";
import { CONNECTIONS_CHANGED, type IssuesSource, useIssuesSource } from "./workplace-issues-source.js";
import { usePaneResize } from "./workplace-resize.js";
import "./workplace-issues.css";

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

function DelegateIssue({
	issue,
	world,
	openDM,
}: {
	issue: IssueSummary;
	world: WorldSnapshot;
	openDM: (id: string) => void;
}) {
	const [to, setTo] = useState("");
	const [note, setNote] = useState("");
	const [progress, setProgress] = useState<{ phase: string; text: string; to: string }>();
	const current = useRef<{ id: string; phase: string } | undefined>(undefined);
	const names = useRef(world.characters);
	names.current = world.characters;
	useEffect(() => {
		const stop = window.agentWorkplace.onReceipt((receipt) => {
			if (receipt.commandId !== current.current?.id) return;
			current.current.phase = receipt.stage;
			const person = names.current.find((person) => person.id === receipt.characterId)?.name ?? receipt.characterId;
			const text =
				receipt.stage === "failed"
					? (receipt.reason ?? "The instruction did not reach them.")
					: receipt.stage === "applied"
						? `${person} received the instruction. Work completion is not yet known.`
						: receipt.stage === "delivered"
							? `Delivered to ${person}; waiting for application.`
							: `Accepted for ${person}; waiting for delivery.`;
			setProgress({ phase: receipt.stage, text, to: receipt.characterId });
		});
		return () => {
			current.current = undefined;
			stop();
		};
	}, []);
	const heads = new Set(world.headquarters.map((team) => team.id));
	for (const person of world.characters) if (person.facts?.reportsTo) heads.add(person.facts.reportsTo);
	const people = world.characters;
	const locked = progress !== undefined && progress.phase !== "failed";
	return (
		<form
			className="wp-issues-delegate"
			aria-label="Delegate issue"
			onSubmit={async (event) => {
				event.preventDefault();
				if (locked || !note.trim() || !people.some((person) => person.id === to)) return;
				const id = crypto.randomUUID();
				current.current = { id, phase: "sending" };
				setProgress({ phase: "sending", text: "Sending instruction...", to });
				try {
					const result = await window.agentWorkplace.delegate(id, {
						to,
						item: { kind: "issue", key: issue.key, summary: issue.summary, url: issue.url },
						ask: "start-work",
						note: note.trim(),
					});
					if (current.current?.id !== id) return;
					if (!result.ok) {
						current.current.phase = "failed";
						setProgress({ phase: "failed", text: result.reason, to });
					} else if (current.current.phase === "sending") {
						current.current.phase = "accepted";
						setProgress({
							phase: "accepted",
							text:
								result.command === "follow_up"
									? "Queued after their current turn. Waiting for delivery."
									: "Instruction accepted. Waiting for delivery.",
							to: result.to,
						});
					}
				} catch (error) {
					if (current.current?.id === id) {
						current.current.phase = "failed";
						setProgress({ phase: "failed", text: failure(error), to });
					}
				}
			}}
		>
			<h3>Delegate to your team</h3>
			<p>This sends an instruction, not an assignment in the issue tracker.</p>
			<div className="wp-field">
				<span>Person or team head</span>
				<Select
					label="Person or team head"
					value={to}
					placeholder="Choose a recipient"
					disabled={locked || !world.connected}
					options={people.map((person) => ({
						value: person.id,
						label: person.name,
						...(heads.has(person.id) ? { detail: "Team head" } : {}),
					}))}
					onChange={setTo}
				/>
			</div>
			<label>
				Goal and context
				<textarea
					maxLength={4000}
					rows={3}
					value={note}
					disabled={locked}
					onChange={(event) => setNote(event.target.value)}
					placeholder="What should they do, and how will you know it is done?"
				/>
			</label>
			<button
				type="submit"
				className="wp-issues-primary"
				disabled={locked || !world.connected || !note.trim() || !people.some((person) => person.id === to)}
			>
				Send instruction
			</button>
			{!world.connected && <p role="status">The agent runtime is disconnected.</p>}
			{!people.length && <p>No awake people are available. Start a person in Org first.</p>}
			{progress && (
				<div role={progress.phase === "failed" ? "alert" : "status"}>
					<p>{progress.text}</p>
					{progress.phase !== "failed" && progress.phase !== "sending" && (
						<button type="button" onClick={() => openDM(progress.to)}>
							Open conversation
						</button>
					)}
				</div>
			)}
		</form>
	);
}

function WriteConfirmation({
	state,
	confirm,
	cancel,
	label = "Confirm Jira change",
}: {
	state: Extract<WriteState, { phase: "confirming" | "sending" }>;
	confirm: () => void;
	cancel: () => void;
	label?: string;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const decline = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const element = dialog.current!;
		const before = document.activeElement;
		element.showModal();
		decline.current?.focus();
		return () => {
			element.close();
			if (before instanceof HTMLElement && before.isConnected) before.focus();
		};
	}, []);
	const sending = state.phase === "sending";
	return (
		<dialog
			ref={dialog}
			className="wp-issues-confirm"
			aria-label={label}
			onCancel={(event) => {
				event.preventDefault();
				if (!sending) cancel();
			}}
		>
			<h2>{state.description.what}</h2>
			<p>{state.description.where}</p>
			<p>As you, under your own account.</p>
			<blockquote>{state.description.text}</blockquote>
			<div>
				<button type="button" ref={decline} disabled={sending} onClick={cancel}>
					Don't send
				</button>
				<button type="button" className="wp-issues-primary" disabled={sending} onClick={confirm}>
					{sending ? "Sending..." : "Send as you"}
				</button>
			</div>
		</dialog>
	);
}

function IssueTransitions({
	issue,
	active,
	onChanged,
	source = "jira",
}: {
	issue: IssueSummary;
	active: boolean;
	onChanged: () => void;
	source?: "jira" | "ado";
}) {
	const ado = source === "ado";
	const [transitions, setTransitions] = useState<JiraTransition[]>();
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const write = useOutsideWrite(window.agentWorkplace);
	const cancel = write.cancel;
	useEffect(() => {
		if (!active) cancel();
	}, [active, cancel]);
	const changed = useRef(onChanged);
	changed.current = onChanged;
	useEffect(() => {
		if (write.state.phase === "sent" && write.state.entry.ok) {
			setTransitions(undefined);
			changed.current();
		}
	}, [write.state]);
	const pending = ["describing", "confirming", "sending"].includes(write.state.phase);
	const service = ado ? "Azure DevOps" : "Jira";
	return (
		<div className="wp-issues-transitions">
			<button
				type="button"
				disabled={loading || pending}
				onClick={async () => {
					setLoading(true);
					setError("");
					try {
						const result = ado
							? await window.agentWorkplace.adoTransitions(issue.key)
							: await window.agentWorkplace.jiraTransitions(issue.key);
						if (result.ok) setTransitions(result.transitions);
						else setError(result.reason);
					} catch (error) {
						setError(failure(error));
					} finally {
						setLoading(false);
					}
				}}
			>
				{loading ? "Loading statuses..." : "Change status"}
			</button>
			{transitions && (
				<section
					className="wp-issues-transition-options"
					aria-label={ado ? "Available Azure DevOps states" : "Available Jira transitions"}
				>
					{transitions.length ? (
						transitions.map((transition) => (
							<button
								key={transition.id}
								type="button"
								disabled={pending}
								onClick={() =>
									void write.ask(
										ado
											? { kind: "ado-transition", key: issue.key, state: transition.id }
											: { kind: "jira-transition", key: issue.key, transition: transition.id },
									)
								}
							>
								{transition.name}
								{!ado && transition.to && transition.to !== transition.name ? ` → ${transition.to}` : ""}
							</button>
						))
					) : (
						<p>No status changes are available.</p>
					)}
				</section>
			)}
			{error && <p role="alert">{error}</p>}
			{write.state.phase === "describing" && <p role="status">Preparing your confirmation...</p>}
			{write.state.phase === "failed" && <p role="alert">{write.state.reason}</p>}
			{write.state.phase === "sent" && (
				<p role={write.state.entry.ok ? "status" : "alert"}>
					{write.state.entry.ok
						? `${service} status updated.`
						: (write.state.entry.reason ?? `${service} did not accept the change.`)}
				</p>
			)}
			{(write.state.phase === "confirming" || write.state.phase === "sending") && (
				<WriteConfirmation
					state={write.state}
					label={ado ? "Confirm Azure DevOps change" : "Confirm Jira change"}
					confirm={() => void write.confirm()}
					cancel={write.cancel}
				/>
			)}
		</div>
	);
}

function AdoComment({ issue, active, onChanged }: { issue: IssueSummary; active: boolean; onChanged: () => void }) {
	const [body, setBody] = useState("");
	const write = useOutsideWrite(window.agentWorkplace);
	const cancel = write.cancel;
	useEffect(() => {
		if (!active) cancel();
	}, [active, cancel]);
	const changed = useRef(onChanged);
	changed.current = onChanged;
	useEffect(() => {
		if (write.state.phase === "sent" && write.state.entry.ok) {
			setBody("");
			changed.current();
		}
	}, [write.state]);
	const pending = ["describing", "confirming", "sending"].includes(write.state.phase);
	return (
		<form
			className="wp-issues-delegate"
			aria-label="Comment on work item"
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || !body.trim()) return;
				void write.ask({ kind: "ado-comment", key: issue.key, body: body.trim() });
			}}
		>
			<label>
				Comment
				<textarea
					maxLength={30000}
					rows={3}
					value={body}
					disabled={pending}
					onChange={(event) => setBody(event.target.value)}
					placeholder="What should Azure DevOps record as you?"
				/>
			</label>
			<button type="submit" className="wp-issues-primary" disabled={pending || !body.trim()}>
				Comment
			</button>
			{write.state.phase === "describing" && <p role="status">Preparing your confirmation...</p>}
			{write.state.phase === "failed" && <p role="alert">{write.state.reason}</p>}
			{write.state.phase === "sent" && (
				<p role={write.state.entry.ok ? "status" : "alert"}>
					{write.state.entry.ok
						? "Comment sent."
						: (write.state.entry.reason ?? "Azure DevOps did not accept the comment.")}
				</p>
			)}
			{(write.state.phase === "confirming" || write.state.phase === "sending") && (
				<WriteConfirmation
					state={write.state}
					label="Confirm Azure DevOps change"
					confirm={() => void write.confirm()}
					cancel={write.cancel}
				/>
			)}
		</form>
	);
}

function IssueDetail({
	source,
	issueKey,
	world,
	active,
	openDM,
	onClose,
	onChanged,
	outsideResults,
}: {
	source: IssuesSource;
	issueKey: string;
	world: WorldSnapshot;
	active: boolean;
	openDM: (id: string) => void;
	onClose: () => void;
	onChanged: () => void;
	outsideResults: boolean;
}) {
	const [detail, setDetail] = useState<ReadIssueDetail>();
	const [error, setError] = useState("");
	const [refresh, setRefresh] = useState(0);
	const [loading, setLoading] = useState(true);
	// biome-ignore lint/correctness/useExhaustiveDependencies: explicit refresh rereads the selected issue
	useEffect(() => {
		let current = true;
		setLoading(true);
		setError("");
		const reading =
			source === "github"
				? window.agentWorkplace.githubIssue(issueKey)
				: source === "ado"
					? window.agentWorkplace.adoIssue(issueKey)
					: window.agentWorkplace.jiraIssue(issueKey);
		void reading
			.then((result) => {
				if (!current) return;
				if (result.ok) setDetail(result.detail);
				else setError(result.reason);
			})
			.catch((error) => {
				if (current) setError(failure(error));
			})
			.finally(() => {
				if (current) setLoading(false);
			});
		return () => {
			current = false;
		};
	}, [source, issueKey, refresh]);
	const openLink = (url: string) => {
		void window.agentWorkplace
			.openLink(url)
			.then((result) => {
				if (!result.ok) setError(result.reason);
			})
			.catch((error) => setError(failure(error)));
	};
	return (
		<section className="wp-issues-detail" aria-label="Issue detail" hidden={!active}>
			<header>
				<span className="wp-issues-detail-key">
					{issueKey}
					{outsideResults && <small>Outside current results</small>}
				</span>
				<div>
					<button
						type="button"
						className="wp-icon-button"
						aria-label="Refresh issue"
						title="Refresh issue"
						disabled={loading}
						onClick={() => setRefresh((value) => value + 1)}
					>
						<Icon name="refresh" />
					</button>
					<button
						type="button"
						className="wp-icon-button"
						aria-label="Close issue"
						title="Close issue"
						onClick={onClose}
					>
						<Icon name="close" />
					</button>
				</div>
			</header>
			{loading && <p role="status">Reading issue...</p>}
			{error && <p role="alert">{error}</p>}
			{detail && (
				<div className="wp-issues-detail-body">
					<div className="wp-issues-eyebrow">
						{detail.issue.project ?? "Jira"} / {detail.issue.type ?? "Issue"}
					</div>
					<h2>
						<span className="wp-issues-title-key">{issueKey} · </span>
						{detail.issue.summary}
					</h2>
					<div className="wp-issues-facts">
						<span className="wp-issues-status" data-category={detail.issue.statusCategory}>
							{detail.issue.status ?? "Unknown status"}
						</span>
						<span>{detail.issue.priority ?? "No priority"}</span>
						<span>{detail.issue.assignee ?? "Unassigned"}</span>
					</div>
					<div className="wp-issues-actions">
						<button type="button" onClick={() => openLink(detail.issue.url)}>
							Open in {source === "github" ? "GitHub" : source === "ado" ? "Azure DevOps" : "Jira"} {"\u2197"}
						</button>
						{source === "jira" && (
							<IssueTransitions
								issue={detail.issue}
								active={active}
								onChanged={() => {
									setRefresh((value) => value + 1);
									onChanged();
								}}
							/>
						)}
						{source === "ado" && (
							<IssueTransitions
								source="ado"
								issue={detail.issue}
								active={active}
								onChanged={() => {
									setRefresh((value) => value + 1);
									onChanged();
								}}
							/>
						)}
					</div>
					<details className="wp-issues-delegate-disclosure">
						<summary>Delegate</summary>
						<DelegateIssue issue={detail.issue} world={world} openDM={openDM} />
					</details>
					<h3>Description</h3>
					<RichView
						className="wp-issues-prose"
						html={detail.descriptionHtml}
						text={detail.descriptionText}
						base={detail.issue.url}
						empty="No description."
						onLink={openLink}
					/>
					<section className="wp-issues-comments" aria-label="Issue comments">
						<h3>
							Comments <span>{detail.comments.length}</span>
						</h3>
						{detail.comments.length ? (
							detail.comments.map((comment) => (
								<article key={comment.id}>
									<header>
										<strong>{comment.author ?? "Unknown author"}</strong>
										<time>{comment.created ? new Date(comment.created).toLocaleString() : ""}</time>
									</header>
									<RichView
										className="wp-issues-prose"
										html={comment.html}
										text={comment.text}
										base={detail.issue.url}
										onLink={openLink}
									/>
								</article>
							))
						) : (
							<p>No comments yet.</p>
						)}
						{source === "ado" && (
							<AdoComment
								issue={detail.issue}
								active={active}
								onChanged={() => {
									setRefresh((value) => value + 1);
									onChanged();
								}}
							/>
						)}
					</section>
				</div>
			)}
		</section>
	);
}

type IssuesProps = { world: WorldSnapshot; active: boolean; openDM: (id: string) => void };

function listedIssues(source: IssuesSource, scope: "mine" | "all", search: string) {
	if (source === "github")
		return scope === "all" ? window.agentWorkplace.githubSearch(search) : window.agentWorkplace.githubAssigned();
	if (source === "ado")
		return scope === "all" ? window.agentWorkplace.adoSearch(search) : window.agentWorkplace.adoAssigned();
	return scope === "all" ? window.agentWorkplace.jiraSearch(search) : window.agentWorkplace.jiraAssigned();
}

export function WorkplaceIssues(props: IssuesProps) {
	const [started, setStarted] = useState(props.active);
	useEffect(() => {
		if (props.active) setStarted(true);
	}, [props.active]);
	const { source, error } = useIssuesSource(started);
	return (
		<>
			{error && props.active && <p role="alert">{error}</p>}
			<IssuesReader {...props} source="jira" active={props.active && source === "jira"} />
			<IssuesReader {...props} source="github" active={props.active && source === "github"} />
			<IssuesReader {...props} source="ado" active={props.active && source === "ado"} />
		</>
	);
}

function IssuesReader({ world, active, openDM, source }: IssuesProps & { source: IssuesSource }) {
	const provider = source === "github" ? "GitHub" : source === "ado" ? "Azure DevOps" : "Jira";
	const [query, setQuery] = useState("");
	const [search, setSearch] = useState("");
	const [scope, setScope] = useState<"mine" | "all">("mine");
	const searchInput = useRef<HTMLInputElement>(null);
	const [issues, setIssues] = useState<IssueSummary[]>([]);
	const [selected, setSelected] = useState<string>();
	const layout = useRef<HTMLDivElement>(null);
	const detailWidth = usePaneResize({
		label: "Issue details width",
		variable: "--wp-issue-width",
		axis: "x",
		direction: -1,
		min: 360,
		max: () => (layout.current?.clientWidth ?? 0) - 326,
		enabled: !!selected,
	});
	const [opened, setOpened] = useState<string[]>([]);
	const [refresh, setRefresh] = useState(0);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [signedOut, setSignedOut] = useState(false);
	const [connectionReady, setConnectionReady] = useState(source !== "ado");
	const [started, setStarted] = useState(active);
	useEffect(() => {
		if (active) setStarted(true);
	}, [active]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: explicit refresh rereads the current Jira query
	useEffect(() => {
		if (!started || !connectionReady) return;
		let current = true;
		setLoading(true);
		setError("");
		void (async () => {
			try {
				if (source === "jira") {
					const status = await window.agentWorkplace.credentialStatus();
					if (!current) return;
					setSignedOut(!status.atlassian);
					if (!status.atlassian) {
						setIssues([]);
						return;
					}
				}
				if (scope === "all" && !search) {
					setIssues([]);
					return;
				}
				const result = await listedIssues(source, scope, search);
				if (!current) return;
				if (result.ok) {
					setIssues(result.issues);
					setSignedOut(false);
				} else {
					setIssues([]);
					setError(result.reason);
					setSignedOut(result.signIn === "atlassian" || result.signIn === "ado");
				}
			} catch (error) {
				if (current) setError(failure(error));
			} finally {
				if (current) setLoading(false);
			}
		})();
		return () => {
			current = false;
		};
	}, [source, started, scope, search, refresh, connectionReady]);
	useEffect(() => {
		if (!started) return;
		let identity = "";
		let generation = 0;
		let current = true;
		const changed = () => {
			setRefresh((value) => value + 1);
			if (source !== "ado") return;
			setConnectionReady(false);
			setLoading(false);
			setError("");
			const mine = ++generation;
			void window.agentWorkplace
				.credentialStatus()
				.then((status) => {
					if (!current || mine !== generation) return;
					const next = JSON.stringify(status.ado ?? null);
					if (identity && next !== identity) {
						setIssues([]);
						setOpened([]);
						setSelected(undefined);
					}
					identity = next;
					setConnectionReady(true);
				})
				.catch((error) => {
					if (current && mine === generation) setError(failure(error));
				});
		};
		changed();
		window.addEventListener(CONNECTIONS_CHANGED, changed);
		return () => {
			current = false;
			window.removeEventListener(CONNECTIONS_CHANGED, changed);
		};
	}, [source, started]);
	return (
		<section className="wp-issues" aria-label="Issues" hidden={!active}>
			<header className="wp-issues-header">
				<div>
					<h1>Issues</h1>
					<span className="wp-issues-source">{provider}</span>
				</div>
				<button
					type="button"
					className="wp-icon-button"
					aria-label="Refresh issues"
					title="Refresh issues"
					disabled={loading}
					onClick={() => {
						if (source === "ado") window.dispatchEvent(new Event(CONNECTIONS_CHANGED));
						else setRefresh((value) => value + 1);
					}}
				>
					<Icon name="refresh" />
				</button>
			</header>
			<div className="wp-issues-toolbar">
				<button
					type="button"
					aria-pressed={scope === "mine"}
					onClick={() => {
						setScope("mine");
						setQuery("");
						setSearch("");
					}}
				>
					My issues
				</button>
				<button
					type="button"
					aria-pressed={scope === "all"}
					onClick={() => {
						setScope("all");
						searchInput.current?.focus();
					}}
				>
					Search all
				</button>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						if (query.trim()) {
							setScope("all");
							setSearch(query.trim());
							setRefresh((value) => value + 1);
						}
					}}
				>
					<input
						type="search"
						ref={searchInput}
						aria-label="Search issues"
						placeholder={`Search all ${provider} issues by title or key`}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
					<button
						type="submit"
						className="wp-icon-button"
						aria-label="Search"
						title={`Search all ${provider} issues`}
						disabled={!query.trim() || loading}
					>
						<Icon name="search" />
					</button>
				</form>
			</div>
			{signedOut && error && (
				<p className="wp-issues-notice" role="alert">
					{error}
				</p>
			)}
			{signedOut && source === "jira" && (
				<AtlassianSignIn onDone={() => window.dispatchEvent(new Event(CONNECTIONS_CHANGED))} />
			)}
			<div
				ref={layout}
				style={detailWidth.style}
				className={`wp-issues-layout${selected ? " has-detail" : ""}`}
				hidden={signedOut}
			>
				<div className="wp-issues-list">
					<div className="wp-issues-list-heading">
						<h2>
							{search ? `Results for “${search}”` : scope === "all" ? `All ${provider} issues` : "Assigned to you"}
						</h2>
						<span>
							{issues.length} {issues.length === 1 ? "issue" : "issues"}
						</span>
					</div>
					{loading && (
						<p className="wp-issues-notice" role="status">
							Loading issues...
						</p>
					)}
					{error && (
						<p className="wp-issues-notice" role="alert">
							{error}
						</p>
					)}
					{!loading && !error && !issues.length && (
						<div className="wp-issues-empty">
							<h3>
								{search ? "No matching issues" : scope === "all" ? `Search across ${provider}` : "You're all caught up"}
							</h3>
							<p>
								{search
									? "Try an issue key or a different search."
									: scope === "all"
										? "Find an issue by title, phrase or key, regardless of assignee."
										: `No unfinished ${provider} issues are assigned to you. Search all to find other work.`}
							</p>
						</div>
					)}
					<div className="wp-issues-rows">
						{issues.map((issue) => (
							<button
								type="button"
								className="wp-issues-row"
								key={issue.key}
								aria-label={`Read issue: ${issue.key} ${issue.summary}`}
								aria-pressed={selected === issue.key}
								disabled={source === "ado" && (!connectionReady || loading)}
								onClick={() => {
									if (source === "ado" && (!connectionReady || loading)) return;
									setOpened((keys) => (keys.includes(issue.key) ? keys : [...keys, issue.key]));
									setSelected(issue.key);
								}}
							>
								<span className="wp-issues-key">{issue.key}</span>
								<strong>{issue.summary}</strong>
								<span className="wp-issues-row-meta">
									<span className="wp-issues-status" data-category={issue.statusCategory}>
										{issue.status ?? "Unknown"}
									</span>
									<span className="wp-issues-priority">{issue.priority ?? "No priority"}</span>
									<span className="wp-issues-assignee">{issue.assignee ?? "Unassigned"}</span>
								</span>
							</button>
						))}
					</div>
				</div>
				{detailWidth.separator}
				<div className="wp-issues-detail-slot" ref={detailWidth.ref} hidden={!selected}>
					{opened.map((key) => (
						<IssueDetail
							source={source}
							key={key}
							issueKey={key}
							world={world}
							active={active && connectionReady && !signedOut && selected === key}
							outsideResults={!issues.some((issue) => issue.key === key)}
							openDM={openDM}
							onClose={() => setSelected(undefined)}
							onChanged={() => setRefresh((value) => value + 1)}
						/>
					))}
				</div>
			</div>
		</section>
	);
}
