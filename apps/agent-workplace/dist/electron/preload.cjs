let electron = require("electron");
//#region apps/agent-workplace/src/electron/preload.ts
var api = {
	reviews: {
		states: (request) => electron.ipcRenderer.invoke("reviews:states", request),
		queue: (request) => electron.ipcRenderer.invoke("reviews:queue", request),
		analytics: (request) => electron.ipcRenderer.invoke("reviews:analytics", request),
		read: (request) => electron.ipcRenderer.invoke("reviews:read", request),
		source: (request) => electron.ipcRenderer.invoke("reviews:source", request),
		freshness: (request) => electron.ipcRenderer.invoke("reviews:freshness", request),
		preview: (request) => electron.ipcRenderer.invoke("reviews:preview", request),
		enqueue: (request) => electron.ipcRenderer.invoke("reviews:enqueue", request),
		manage: (request) => electron.ipcRenderer.invoke("reviews:manage", request),
		signOff: (request) => electron.ipcRenderer.invoke("reviews:signOff", request)
	},
	communications: {
		sendMail: (request) => electron.ipcRenderer.invoke("communications:sendMail", request),
		findChannels: (request) => electron.ipcRenderer.invoke("communications:findChannels", request),
		createChannel: (request) => electron.ipcRenderer.invoke("communications:createChannel", request),
		readThread: (request) => electron.ipcRenderer.invoke("communications:readThread", request),
		searchMessages: (request) => electron.ipcRenderer.invoke("communications:searchMessages", request),
		post: (request) => electron.ipcRenderer.invoke("communications:post", request),
		join: (request) => electron.ipcRenderer.invoke("communications:join", request),
		leave: (request) => electron.ipcRenderer.invoke("communications:leave", request),
		invite: (request) => electron.ipcRenderer.invoke("communications:invite", request),
		removeInvitations: (request) => electron.ipcRenderer.invoke("communications:removeInvitations", request),
		pin: (request) => electron.ipcRenderer.invoke("communications:pin", request),
		react: (request) => electron.ipcRenderer.invoke("communications:react", request),
		markRead: (request) => electron.ipcRenderer.invoke("communications:markRead", request),
		archive: (request) => electron.ipcRenderer.invoke("communications:archive", request),
		reopen: (request) => electron.ipcRenderer.invoke("communications:reopen", request),
		status: (request) => electron.ipcRenderer.invoke("communications:status", request)
	},
	terminal: {
		create: (request) => electron.ipcRenderer.invoke("terminal:create", request),
		write: (request) => electron.ipcRenderer.invoke("terminal:write", request),
		resize: (request) => electron.ipcRenderer.invoke("terminal:resize", request),
		close: (request) => electron.ipcRenderer.invoke("terminal:close", request),
		onEvent(listener) {
			const forward = (_event, event) => listener(event);
			electron.ipcRenderer.on("terminal:event", forward);
			return () => electron.ipcRenderer.removeListener("terminal:event", forward);
		}
	},
	workspace: {
		repositories: () => electron.ipcRenderer.invoke("workspace:repositories"),
		files: (request) => electron.ipcRenderer.invoke("workspace:files", request),
		worktrees: (request) => electron.ipcRenderer.invoke("workspace:worktrees", request),
		resolvePaths: (request) => electron.ipcRenderer.invoke("workspace:resolve-paths", request),
		tree: (request) => electron.ipcRenderer.invoke("workspace:tree", request),
		readFile: (request) => electron.ipcRenderer.invoke("workspace:read-file", request),
		saveFile: (request) => electron.ipcRenderer.invoke("workspace:save-file", request)
	},
	workGraph: { graph: (request) => electron.ipcRenderer.invoke("work-graph:graph", request) },
	knowledge: {
		graph: (request) => electron.ipcRenderer.invoke("knowledge:graph", request),
		content: (request) => electron.ipcRenderer.invoke("knowledge:content", request)
	},
	git: {
		overview: (request) => electron.ipcRenderer.invoke("git:overview", request),
		log: (request) => electron.ipcRenderer.invoke("git:log", request),
		show: (request) => electron.ipcRenderer.invoke("git:show", request),
		diff: (request) => electron.ipcRenderer.invoke("git:diff", request),
		run: (request) => electron.ipcRenderer.invoke("git:run", request)
	},
	snapshot: () => electron.ipcRenderer.invoke("world:snapshot"),
	onUpdate(listener) {
		const forward = (_event, update) => listener(update);
		electron.ipcRenderer.on("world:update", forward);
		return () => electron.ipcRenderer.removeListener("world:update", forward);
	},
	feed: () => electron.ipcRenderer.invoke("world:feed"),
	onFeed(listener) {
		const forward = (_event, lines) => listener(lines);
		electron.ipcRenderer.on("world:feed", forward);
		return () => electron.ipcRenderer.removeListener("world:feed", forward);
	},
	goToTerminal: (characterId) => electron.ipcRenderer.invoke("world:terminal", characterId),
	profile: (characterId) => electron.ipcRenderer.invoke("world:profile", characterId),
	conversation: (characterId, before, textOnly) => electron.ipcRenderer.invoke("world:conversation", characterId, before, textOnly),
	searchConversations: (query) => electron.ipcRenderer.invoke("world:search-conversations", query),
	markSeen: (characterId) => electron.ipcRenderer.invoke("world:mark-seen", characterId),
	setAvatarLook: (look) => electron.ipcRenderer.invoke("world:avatar-look", look),
	themes: () => electron.ipcRenderer.invoke("world:themes"),
	setTheme: (id) => electron.ipcRenderer.invoke("world:set-theme", id),
	setDesk: (desk) => electron.ipcRenderer.invoke("world:set-desk", desk),
	instruct: (characterId, commandId, instruction) => electron.ipcRenderer.invoke("world:instruct", characterId, commandId, instruction),
	onReceipt(listener) {
		const forward = (_event, receipt) => listener(receipt);
		electron.ipcRenderer.on("world:receipt", forward);
		return () => electron.ipcRenderer.removeListener("world:receipt", forward);
	},
	watchReplies: (characterIds) => electron.ipcRenderer.invoke("world:watch-replies", characterIds),
	onReply(listener) {
		const forward = (_event, event) => listener(event);
		electron.ipcRenderer.on("world:reply", forward);
		return () => electron.ipcRenderer.removeListener("world:reply", forward);
	},
	wake: (characterId) => electron.ipcRenderer.invoke("world:wake", characterId),
	callIn: (request) => electron.ipcRenderer.invoke("world:call-in", request),
	endSession: (characterId, confirmed, dissolve) => electron.ipcRenderer.invoke("world:end-session", characterId, confirmed, dissolve),
	sendMail: (characterId, body) => electron.ipcRenderer.invoke("world:send-mail", characterId, body),
	readThread: (thread) => electron.ipcRenderer.invoke("world:read-thread", thread),
	replyThread: (thread, body) => electron.ipcRenderer.invoke("world:reply-thread", thread, body),
	readTask: (task) => electron.ipcRenderer.invoke("world:read-task", task),
	assignTask: (person, task) => electron.ipcRenderer.invoke("world:assign-task", person, task),
	unassignTask: (person, task) => electron.ipcRenderer.invoke("world:unassign-task", person, task),
	closeTask: (task, status) => electron.ipcRenderer.invoke("world:close-task", task, status),
	readOutside: (request) => electron.ipcRenderer.invoke("world:read-outside", request),
	setOutsideModes: (modes) => electron.ipcRenderer.invoke("world:outside-modes", modes),
	setOutsideRule: (request) => electron.ipcRenderer.invoke("world:outside-rule", request),
	readNotes: (request) => electron.ipcRenderer.invoke("world:read-notes", request),
	listCanvases: (request) => electron.ipcRenderer.invoke("world:list-canvases", request),
	readCanvas: (id) => electron.ipcRenderer.invoke("world:read-canvas", id),
	writeCanvas: (write) => electron.ipcRenderer.invoke("world:write-canvas", write),
	readWorkplaceThread: (thread) => electron.ipcRenderer.invoke("world:workplace-thread", thread),
	setChannelMembership: (thread, joined) => electron.ipcRenderer.invoke("world:channel-membership", thread, joined),
	recruit: (request) => electron.ipcRenderer.invoke("world:recruit", request),
	rename: (characterId, name) => electron.ipcRenderer.invoke("world:rename", characterId, name),
	roles: () => electron.ipcRenderer.invoke("world:roles"),
	organizationLifetime: (root) => electron.ipcRenderer.invoke("world:organization-lifetime", root),
	incorporateOrganization: (root) => electron.ipcRenderer.invoke("world:incorporate-organization", root),
	orgMove: (request) => electron.ipcRenderer.invoke("world:org-move", request),
	orgStart: (request) => electron.ipcRenderer.invoke("world:org-start", request),
	onOrgStart(listener) {
		const forward = (_event, progress) => listener(progress);
		electron.ipcRenderer.on("world:org-progress", forward);
		return () => electron.ipcRenderer.removeListener("world:org-progress", forward);
	},
	retirePeople: (request) => electron.ipcRenderer.invoke("world:retire-people", request),
	onRetirePeople(listener) {
		const forward = (_event, progress) => listener(progress);
		electron.ipcRenderer.on("world:departures", forward);
		return () => electron.ipcRenderer.removeListener("world:departures", forward);
	},
	retire: (characterId, reason, handoff, successor) => electron.ipcRenderer.invoke("world:retire", characterId, reason, handoff, successor),
	openNotepad: (coordinatorId) => electron.ipcRenderer.invoke("world:open-notepad", coordinatorId),
	saveNotepad: (coordinatorId, text, base) => electron.ipcRenderer.invoke("world:save-notepad", coordinatorId, text, base),
	closeNotepad: () => electron.ipcRenderer.invoke("world:close-notepad"),
	onNotepad(listener) {
		const forward = (_event, change) => listener(change);
		electron.ipcRenderer.on("world:notepad", forward);
		return () => electron.ipcRenderer.removeListener("world:notepad", forward);
	},
	openFile: (href, base) => electron.ipcRenderer.invoke("world:open-file", href, base),
	openLink: (url) => electron.ipcRenderer.invoke("world:open-link", url),
	codeAuthor: (path) => electron.ipcRenderer.invoke("world:code-author", path),
	browserPage: (characterId, callId) => electron.ipcRenderer.invoke("world:browser-page", characterId, callId),
	...places()
};
function places() {
	const call = (channel) => (...args) => electron.ipcRenderer.invoke(`places:${channel}`, ...args);
	return {
		credentialStatus: call("credential-status"),
		githubStatus: call("github-status"),
		googleStatus: call("google-status"),
		adoStatus: call("ado-status"),
		setAdoConnection: call("set-ado-connection"),
		clearAdoConnection: call("clear-ado-connection"),
		githubAssigned: call("github-assigned"),
		githubSearch: call("github-search"),
		githubIssue: call("github-issue"),
		signInAtlassian: call("sign-in-atlassian"),
		signOutAtlassian: call("sign-out-atlassian"),
		signInSlack: call("sign-in-slack"),
		signOutSlack: call("sign-out-slack"),
		setSlackSendAsMe: call("set-slack-send-as-me"),
		pullRequests: call("pull-requests"),
		pullRequest: call("pull-request"),
		jiraAssigned: call("jira-assigned"),
		jiraSearch: call("jira-search"),
		jiraIssue: call("jira-issue"),
		jiraTransitions: call("jira-transitions"),
		adoAssigned: call("ado-assigned"),
		adoSearch: call("ado-search"),
		adoIssue: call("ado-issue"),
		adoTransitions: call("ado-transitions"),
		confluenceSearch: call("confluence-search"),
		confluencePage: call("confluence-page"),
		libraryRecent: call("library-recent"),
		slackUnread: call("slack-unread"),
		slackSearch: call("slack-search"),
		slackConversations: call("slack-conversations"),
		slackChannel: call("slack-channel"),
		slackThread: call("slack-thread"),
		slackMarkRead: call("slack-mark-read"),
		describeWrite: call("describe-write"),
		confirmWrite: call("confirm-write"),
		outsideWrites: call("outside-writes"),
		onOutsideWrite(listener) {
			const forward = (_event, entry) => listener(entry);
			electron.ipcRenderer.on("places:outside-write", forward);
			return () => electron.ipcRenderer.removeListener("places:outside-write", forward);
		},
		delegate: call("delegate")
	};
}
electron.contextBridge.exposeInMainWorld("agentWorkplace", api);
//#endregion
