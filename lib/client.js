window.__ModuleLoader__.load({
	id: "river-dev-runner",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");

		const { useSyncExternalStore, useEffect, useRef, useState } = react;

		// ------------------------------------------------------------------
		// Store: `state` is the mutable source; every emit() publishes a NEW
		// shallow snapshot reference, because useSyncExternalStore skips
		// re-renders when getSnapshot returns an Object.is-identical value.
		// Nested objects stay shared (reads are live; scalars are copied).
		// ------------------------------------------------------------------
		let savedPill = null;
		try {
			const raw = typeof localStorage !== "undefined" ? localStorage.getItem("river-dev-runner-pill") : null;
			if (raw) {
				const parsed = JSON.parse(raw);
				if (typeof parsed?.right === "number" && typeof parsed?.bottom === "number") savedPill = parsed;
			}
		} catch {}
		const state = {
			status: { projects: [], config: { projects: [], ui: {} } },
			panelOpen: false,
			editOpen: false,
			busy: {},
			lastError: null,
			configDraft: "",
			draftError: null,
			logOpen: {},
			pill: savedPill || { right: 16, bottom: 16 },
			scope: "workspace", // "workspace" | "all"
			addFlow: { open: false, path: "", detecting: false, error: null, drafts: [] },
		};
		let snapshot = { ...state };
		const listeners = new Set();
		const emit = () => { snapshot = { ...state }; for (const l of listeners) l() };
		const subscribe = (cb) => { listeners.add(cb); return () => listeners.delete(cb) };
		const getSnapshot = () => snapshot;

		const API = "/api/river-dev-runner";

		const ICON_SVG = `<svg style="width:100%;height:100%;display:block" t="1786686129256" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1654" xmlns:xlink="http://www.w3.org/1999/xlink" width="256" height="256"><path d="M0 512c0 282.624 229.376 512 512 512s512-229.376 512-512S794.624 0 512 0 0 229.376 0 512z" fill="#333333" p-id="1655"></path><path d="M863.744 311.296c-2.048-33.792-30.72 5.12-42.496 10.24-18.944 8.704-36.864 4.096-55.808 9.728-11.776 3.584-20.48 13.312-31.232 18.432-6.144-6.144-6.656-15.36-11.264-23.04-12.8-19.968-39.424-21.504-52.736-37.888-9.728-11.776-7.68-26.624-18.432-35.84h-3.072c-17.92 4.096-23.04 31.232-25.088 48.128-5.12 48.128 18.432 91.648 56.32 119.296 0 30.72-13.312 34.304-38.912 9.216-37.376-35.84-74.24-71.168-114.688-102.4-8.704-9.728-11.776-19.456-3.584-31.232 43.008-34.304-7.68-40.96-38.4-31.744-44.544 19.968-82.432 24.064-130.56 16.384-97.28 0-185.344 81.408-190.976 178.176-2.048 21.504-2.56 43.008 0 64.512v4.096c7.68 117.76 110.592 227.84 227.84 240.128l19.456 1.536c43.52 3.584 87.552-2.048 128.512-17.408h1.024c6.656-2.56 12.8-5.12 18.944-8.192 7.68-4.096 37.888-27.648 40.448-28.16 2.048 0 18.944 6.656 25.088 8.192 18.432 3.072 97.28 10.752 94.208-19.456-1.536-15.36-49.152-25.6-61.952-32.256-2.048-1.024-6.144 0-4.096-5.12 4.096-9.216 31.232-35.328 39.936-47.616 37.888-52.224 56.32-113.664 57.344-177.152 0-15.872 21.504-12.8 34.816-17.92 44.544-16.896 82.944-62.976 79.872-113.152zM584.704 711.68c-70.144 8.704-93.696-32.256-145.408-63.488-16.384-9.728-57.856-36.864-47.616 4.096 3.584 14.848 25.088 31.744 3.072 41.472-23.552 10.752-61.952-11.776-80.896-25.6-50.688-37.888-90.112-104.448-100.864-166.912-2.048-12.8-10.752-54.784 4.608-59.392 52.736-15.36 137.216 21.504 179.712 52.736 69.632 51.2 100.352 136.704 164.352 194.56 4.608 4.096 23.552 15.872 25.088 17.408 0 0 1.024 6.656-1.536 6.144z m-39.936-214.016c11.776 11.776-11.264 22.528-14.848 10.24-2.048-7.68 7.68-17.408 14.848-10.24z m80.896 51.2c-14.848 15.872-56.32 3.072-60.928-16.896-3.584-15.36 6.144-35.328-10.752-45.056-9.216-5.12-39.936-5.632-25.6-20.992 19.456-20.992 55.808 7.168 70.144 23.552 8.704 9.728 37.376 49.152 27.136 59.904z" fill="#FFFFFF" p-id="1656"></path></svg>`;

		async function call(path, body) {
			const res = await fetch(API + path, body === undefined ? { cache: "no-store" } : {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			const data = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
			return data;
		}

		async function refresh() {
			try {
				state.status = await call("/status");
				state.lastError = null;
			} catch (err) {
				state.lastError = "状态刷新失败: " + (err?.message || err);
			}
			emit();
		}

		async function refreshConfig() {
			try {
				const cfg = await call("/config");
				state.status.config = cfg;
				state.lastError = null;
			} catch (err) {
				state.lastError = "配置读取失败: " + (err?.message || err);
			}
			emit();
		}

		async function action(kind, projectId) {
			if (state.busy[projectId + ":" + kind]) return;
			state.busy[projectId + ":" + kind] = true;
			state.lastError = null;
			emit();
			try {
				const data = await call("/" + kind, { projectId });
				state.status = data;
			} catch (err) {
				state.lastError = (kind === "start" ? "启动失败: " : "操作失败: ") + (err?.message || err);
			}
			delete state.busy[projectId + ":" + kind];
			emit();
		}

		async function detectProject() {
			if (!state.addFlow.path.trim() || state.addFlow.detecting) return;
			state.addFlow.detecting = true;
			state.addFlow.error = null;
			state.addFlow.drafts = [];
			emit();
			try {
				const res = await call("/detect", { cwd: state.addFlow.path.trim() });
				const existingCwds = new Set((state.status?.config?.projects || []).map((p) => normPath(p.cwd)));
				const proposals = Array.isArray(res.proposals) ? res.proposals : (res.proposal ? [res.proposal] : []);
				state.addFlow.drafts = proposals.map((p) => {
					const exists = existingCwds.has(normPath(p.cwd));
					return {
						cwd: p.cwd || "",
						name: p.name || "",
						command: p.command || "",
						hotReload: p.hotReload || "restart",
						kind: p.kind || "未知项目",
						confidence: p.confidence || "none",
						notes: p.notes || "",
						selected: !exists,
						existing: exists,
					};
				});
			} catch (err) {
				state.addFlow.error = "识别失败: " + (err?.message || err);
			}
			state.addFlow.detecting = false;
			emit();
		}

		async function saveProjects() {
			const drafts = state.addFlow.drafts;
			const toAdd = drafts.filter((d) => d.selected && !d.existing && d.name.trim() && d.command.trim());
			if (!toAdd.length) {
				state.addFlow.error = "没有可保存的项目（请勾选并确保名称与命令非空）";
				emit();
				return;
			}
			const existing = [...(state.status?.config?.projects || [])];
			const usedIds = new Set(existing.map((p) => p.id));
			const added = [];
			for (const d of toAdd) {
				let base = (d.cwd.split(/[\\/]/).filter(Boolean).pop() || "project").replace(/[^\w\u4e00-\u9fa5-]/g, "-").slice(0, 40);
				let id = base;
				let n = 2;
				while (usedIds.has(id)) id = base + "-" + (n++);
				usedIds.add(id);
				added.push({ id, name: d.name.trim(), cwd: d.cwd, command: d.command.trim(), hotReload: d.hotReload });
			}
			try {
				await call("/config/save", { config: { projects: [...existing, ...added], ui: (state.status?.config?.ui) || { corner: "bottom-right" } } });
				state.addFlow = { open: false, path: "", detecting: false, error: null, drafts: [] };
				await refresh();
				emit();
			} catch (err) {
				state.addFlow.error = "保存失败: " + (err?.message || err);
				emit();
			}
		}

		// ------------------------------------------------------------------
		// Theme-aware inline styles (reuse the app's CSS variable palette).
		// ------------------------------------------------------------------
		const C = {
			bg: "var(--dsw-alias-bg-layer-2, #161b22)",
			bgDeep: "var(--dsw-alias-bg-layer-3, #0d1117)",
			fg: "var(--dsw-alias-label-primary, #e6edf3)",
			fg2: "var(--dsw-alias-label-secondary, #8b949e)",
			fg3: "var(--dsw-alias-label-tertiary, #6e7681)",
			border: "var(--dsw-alias-border-l2, #30363d)",
			accent: "var(--dsw-alias-state-business-primary, #58a6ff)",
			hover: "var(--dsw-alias-interactive-bg-hover, rgba(110,118,129,0.15))",
			error: "var(--dsw-alias-label-error, #f85149)",
			ok: "#3fb950",
			warn: "#d29922",
		};

		const pillStyle = {
			position: "fixed",
			zIndex: 900,
			pointerEvents: "auto",
			display: "flex",
			alignItems: "center",
			gap: 8,
			padding: "9px 16px",
			borderRadius: 999,
			background: C.bg,
			border: "1px solid " + C.border,
			boxShadow: "0 1px 6px rgba(0,0,0,0.18)",
			color: C.fg,
			fontSize: 13.5,
			fontFamily: "inherit",
			cursor: "grab",
			userSelect: "none",
			WebkitUserSelect: "none",
			touchAction: "none",
			lineHeight: "20px",
		};

		const panelBaseStyle = {
			position: "fixed",
			zIndex: 901,
			pointerEvents: "auto",
			width: 420,
			maxWidth: "calc(100vw - 32px)",
			display: "flex",
			flexDirection: "column",
			background: C.bg,
			border: "1px solid " + C.border,
			borderRadius: 12,
			boxShadow: "0 12px 40px rgba(0,0,0,0.45)",
			color: C.fg,
			fontSize: 13,
			fontFamily: "inherit",
			overflow: "hidden",
		};

		const btnStyle = (danger, disabled) => ({
			appearance: "none",
			font: "inherit",
			fontSize: 12,
			lineHeight: "16px",
			color: disabled ? C.fg3 : danger ? C.error : C.fg2,
			background: "transparent",
			border: "1px solid " + C.border,
			borderRadius: 6,
			padding: "3px 9px",
			cursor: disabled ? "default" : "pointer",
			opacity: disabled ? 0.5 : 1,
		});

		const STATE_UI = {
			stopped: { label: "已停止", color: C.fg3 },
			starting: { label: "启动中", color: C.accent },
			running: { label: "运行中", color: C.ok },
			stopping: { label: "停止中", color: C.warn },
			failed: { label: "失败", color: C.error },
		};

		function normPath(p) {
			return String(p || "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
		}

		// ------------------------------------------------------------------
		// Panel component (registered into shell.overlay).
		// ------------------------------------------------------------------
		function DevRunner(props) {
			const snap = useSyncExternalStore(subscribe, getSnapshot);
			// useSessions is a SELECTOR hook (useSyncExternalStoreWithSelector):
			// it must receive a selector function. Return the focused workspace
			// cwd (a primitive) so re-renders happen only when focus changes.
			const focusedCwd = normPath(props.useSessions((s) => s?.byId?.[s?.current]?.cwd));

			useEffect(() => {
				refresh();
				refreshConfig();
				const t = setInterval(refresh, 1500);
				return () => clearInterval(t);
			}, []);

			// -------- pill drag (pointer events; click vs drag by threshold) --------
			const dragRef = useRef(null);
			const onPillPointerDown = (e) => {
				if (e.button !== 0) return;
				dragRef.current = {
					id: e.pointerId,
					startX: e.clientX,
					startY: e.clientY,
					right: snap.pill.right,
					bottom: snap.pill.bottom,
					moved: false,
				};
				try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
			};
			const onPillPointerMove = (e) => {
				const d = dragRef.current;
				if (!d || e.pointerId !== d.id) return;
				const dx = e.clientX - d.startX;
				const dy = e.clientY - d.startY;
				if (!d.moved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
				d.moved = true;
				state.pill.right = Math.max(8, Math.min(window.innerWidth - 84, d.right - dx));
				state.pill.bottom = Math.max(8, Math.min(window.innerHeight - 84, d.bottom - dy));
				emit();
			};
			const onPillPointerUp = (e) => {
				const d = dragRef.current;
				if (!d || e.pointerId !== d.id) return;
				dragRef.current = null;
				if (d.moved) {
					try { localStorage.setItem("river-dev-runner-pill", JSON.stringify(state.pill)) } catch {}
				} else {
					state.panelOpen = !state.panelOpen;
				}
				emit();
			};

			// -------- workspace scoping --------
			const workspaces = props.useWorkspaces((w) => w.items) || [];
			const wsOf = (cwd) => {
				const n = normPath(cwd);
				if (!n) return null;
				return workspaces.find((w) => n === normPath(w.path) || n.startsWith(normPath(w.path) + "\\")) || null;
			};
			const focusedWsPath = focusedCwd ? (wsOf(focusedCwd)?.path ?? focusedCwd) : null;
			const scoped = snap.scope === "workspace";
			const projects = snap.status?.projects || [];
			const visibleProjects = scoped && focusedWsPath
				? projects.filter((p) => normPath(wsOf(p.cwd)?.path ?? p.cwd) === normPath(focusedWsPath))
				: projects;
			const focusedWsTitle = focusedCwd ? wsOf(focusedCwd)?.title : null;
			const runningCount = projects.filter((p) => p.state === "running" || p.state === "starting").length;
			const failedCount = projects.filter((p) => p.state === "failed").length;
			const scopeBtnStyle = (active) => ({
				...btnStyle(false, false),
				borderColor: active ? C.accent : C.border,
				color: active ? C.accent : C.fg2,
			});

			// -------- derived geometry (panel follows the pill) --------
			const pill = snap.pill;
			const panelBottom = pill.bottom + 54;
			const panelMaxHeight = Math.max(200, Math.min(680, Math.floor(window.innerHeight * 0.85), window.innerHeight - panelBottom - 16));
			const panelRight = Math.max(8, Math.min(pill.right, window.innerWidth - 428));

			const rows = visibleProjects.map((p) => {
				const focused = focusedCwd && normPath(p.cwd) === focusedCwd;
				const st = STATE_UI[p.state] || STATE_UI.stopped;
				const busy = snap.busy;
				const logOpen = !!snap.logOpen[p.id];
				const ws = wsOf(p.cwd);
				return react_jsx_runtime.jsxs("div", {
					key: p.id,
					style: { padding: "10px 14px", borderTop: "1px solid " + C.border, display: "flex", flexDirection: "column", gap: 8 },
					children: [
						react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 }, children: [
							react_jsx_runtime.jsx("span", { style: { width: 8, height: 8, borderRadius: "50%", background: st.color, flex: "none" } }),
							react_jsx_runtime.jsx("span", { style: { fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }, title: p.cwd, children: p.name }),
							!scoped && ws && react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.fg3, border: "1px solid " + C.border, borderRadius: 999, padding: "0 7px", flex: "none", maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: ws.title }),
							focused && react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.accent, border: "1px solid " + C.accent, borderRadius: 999, padding: "0 7px", flex: "none" }, children: "焦点" }),
							react_jsx_runtime.jsx("span", { style: { fontSize: 12, color: st.color, flex: "none" }, children: st.label }),
						] }),
						p.error && react_jsx_runtime.jsx("div", { style: { fontSize: 12, color: C.error, wordBreak: "break-all" }, children: p.error }),
						react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }, children: [
							p.state === "running" || p.state === "starting"
								? react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, !!busy[p.id + ":stop"]), disabled: !!busy[p.id + ":stop"], onClick: () => action("stop", p.id), children: busy[p.id + ":stop"] ? "停止中…" : "■ 停止" })
								: react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, !!busy[p.id + ":start"]), disabled: !!busy[p.id + ":start"], onClick: () => action("start", p.id), children: busy[p.id + ":start"] ? "启动中…" : "▶ 启动" }),
							p.hotReload !== "none" && react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, p.state !== "running" || !!busy[p.id + ":reload"]), disabled: p.state !== "running" || !!busy[p.id + ":reload"], onClick: () => action("reload", p.id), title: p.hotReload === "flutter" ? "Dart VM Service reloadSources" : "重启进程", children: "⟳ 热重载" }),
							react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, p.state !== "running" || !!busy[p.id + ":restart"]), disabled: p.state !== "running" || !!busy[p.id + ":restart"], onClick: () => action("restart", p.id), children: "⭮ 重启" }),
							react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { snap.logOpen[p.id] = !logOpen; emit(); }, children: (logOpen ? "▾ " : "▸ ") + "日志" }),
						] }),
						logOpen && react_jsx_runtime.jsx(LogBox, { project: p }),
					],
				});
			});

			return react_jsx_runtime.jsxs(react_jsx_runtime.Fragment, { children: [
				// -------- floating pill (always visible, draggable) --------
				react_jsx_runtime.jsxs("div", {
					style: { ...pillStyle, right: pill.right, bottom: pill.bottom },
					role: "button",
					title: "开发项目运行器（拖动移动 / 点击展开）",
					onPointerDown: onPillPointerDown,
					onPointerMove: onPillPointerMove,
					onPointerUp: onPillPointerUp,
					onPointerCancel: onPillPointerUp,
					children: [
						react_jsx_runtime.jsx("span", { style: { width: 24, height: 24, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.10)", borderRadius: 6 }, dangerouslySetInnerHTML: { __html: ICON_SVG } }),
						react_jsx_runtime.jsx("span", { children: "项目启动" }),
						react_jsx_runtime.jsx("span", { style: { width: 8, height: 8, borderRadius: "50%", background: runningCount > 0 ? C.ok : failedCount > 0 ? C.error : C.fg3, flex: "none" } }),
					],
				}),
				// -------- panel (follows the pill) --------
				snap.panelOpen && react_jsx_runtime.jsxs("div", { style: { ...panelBaseStyle, right: panelRight, bottom: panelBottom, maxHeight: panelMaxHeight }, children: [
					react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 6, padding: "10px 14px 8px" }, children: [
						react_jsx_runtime.jsx("span", { style: { fontWeight: 600, flex: 1 }, children: "开发项目运行器" }),
						react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), title: "识别文件夹内的所有项目并生成启动命令", onClick: () => { state.addFlow = { open: true, path: focusedCwd || "", detecting: false, error: null, drafts: [] }; emit(); }, children: "＋ 增加项目" }),
						react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { state.editOpen = !state.editOpen; if (state.editOpen) { state.configDraft = JSON.stringify(snap.status?.config || { projects: [], ui: {} }, null, 2); state.draftError = null; } emit(); }, children: state.editOpen ? "完成" : "⚙" }),
						react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { state.panelOpen = false; emit(); }, children: "✕" }),
					] }),
					// -------- scope switcher --------
					react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 6, padding: "0 14px 8px" }, children: [
						react_jsx_runtime.jsx("button", { type: "button", style: scopeBtnStyle(scoped), onClick: () => { state.scope = "workspace"; emit(); }, children: "当前工作区" }),
						react_jsx_runtime.jsx("button", { type: "button", style: scopeBtnStyle(!scoped), onClick: () => { state.scope = "all"; emit(); }, children: "全部项目" }),
						scoped && focusedWsTitle && react_jsx_runtime.jsx("span", { style: { fontSize: 12, color: C.fg3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, children: "工作区：" + focusedWsTitle }),
						scoped && !focusedCwd && react_jsx_runtime.jsx("span", { style: { fontSize: 12, color: C.fg3 }, children: "未聚焦工作区，显示全部" }),
					] }),
					// -------- scrollable content --------
					react_jsx_runtime.jsxs("div", { style: { flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column" }, children: [
					// -------- add-project flow (multi-project aware) --------
					snap.addFlow.open && react_jsx_runtime.jsxs("div", { style: { padding: "0 14px 10px", display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid " + C.border, paddingTop: 10 }, children: [
						react_jsx_runtime.jsx("div", { style: { fontSize: 12, fontWeight: 600 }, children: "增加项目（自动识别文件夹内的所有项目及运行方式）" }),
						react_jsx_runtime.jsx("input", {
							value: snap.addFlow.path,
							onChange: (e) => { state.addFlow.path = e.target.value; emit(); },
							placeholder: "工作区/文件夹路径，如 D:\\code\\my-workspace",
							spellCheck: false,
							style: { width: "100%", boxSizing: "border-box", background: C.bgDeep, color: C.fg, border: "1px solid " + C.border, borderRadius: 8, padding: "6px 10px", fontFamily: "Consolas, monospace", fontSize: 12, lineHeight: 1.5 },
						}),
						react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: 8, alignItems: "center" }, children: [
							react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, snap.addFlow.detecting), disabled: snap.addFlow.detecting, onClick: detectProject, children: snap.addFlow.detecting ? "识别中…" : "🔍 识别全部项目" }),
							react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { state.addFlow.open = false; emit(); }, children: "取消" }),
						] }),
						snap.addFlow.error && react_jsx_runtime.jsx("div", { style: { fontSize: 12, color: C.error, wordBreak: "break-all" }, children: snap.addFlow.error }),
						snap.addFlow.drafts.length === 1 && react_jsx_runtime.jsxs("div", { style: { display: "flex", flexDirection: "column", gap: 6, background: C.bgDeep, border: "1px solid " + C.border, borderRadius: 8, padding: 10 }, children: [
							react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }, children: [
								react_jsx_runtime.jsx("span", { style: { fontSize: 12, color: C.accent, border: "1px solid " + C.accent, borderRadius: 999, padding: "1px 8px" }, children: snap.addFlow.drafts[0].kind }),
								react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.fg3 }, children: snap.addFlow.drafts[0].confidence === "rule" ? "规则识别" : snap.addFlow.drafts[0].confidence === "llm" ? "AI 识别" : "待手动填写" }),
								snap.addFlow.drafts[0].existing && react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.warn }, children: "已在配置中" }),
							] }),
							react_jsx_runtime.jsx("input", {
								value: snap.addFlow.drafts[0].name,
								onChange: (e) => { snap.addFlow.drafts[0].name = e.target.value; emit(); },
								placeholder: "项目名称",
								style: { width: "100%", boxSizing: "border-box", background: C.bg, color: C.fg, border: "1px solid " + C.border, borderRadius: 6, padding: "5px 9px", fontFamily: "inherit", fontSize: 12, lineHeight: 1.5 },
							}),
							react_jsx_runtime.jsx("input", {
								value: snap.addFlow.drafts[0].command,
								onChange: (e) => { snap.addFlow.drafts[0].command = e.target.value; emit(); },
								placeholder: "启动命令（可修改）",
								spellCheck: false,
								style: { width: "100%", boxSizing: "border-box", background: C.bg, color: C.fg, border: "1px solid " + C.border, borderRadius: 6, padding: "5px 9px", fontFamily: "Consolas, monospace", fontSize: 12, lineHeight: 1.5 },
							}),
							react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8 }, children: [
								react_jsx_runtime.jsx("span", { style: { fontSize: 12, color: C.fg3 }, children: "热重载:" }),
								react_jsx_runtime.jsx("select", {
									value: snap.addFlow.drafts[0].hotReload,
									onChange: (e) => { snap.addFlow.drafts[0].hotReload = e.target.value; emit(); },
									style: { background: C.bg, color: C.fg, border: "1px solid " + C.border, borderRadius: 6, padding: "4px 8px", fontSize: 12 },
									children: [
										react_jsx_runtime.jsx("option", { value: "flutter", children: "flutter（VM 热重载）" }),
										react_jsx_runtime.jsx("option", { value: "restart", children: "restart（重启进程）" }),
										react_jsx_runtime.jsx("option", { value: "none", children: "none（不支持）" }),
									],
								}),
							] }),
							snap.addFlow.drafts[0].notes && react_jsx_runtime.jsx("div", { style: { fontSize: 11.5, color: C.fg3 }, children: snap.addFlow.drafts[0].notes }),
							react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: 8, justifyContent: "flex-end" }, children: [
								react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: saveProjects, children: "✓ 保存到配置" }),
							] }),
						] }),
						snap.addFlow.drafts.length > 1 && react_jsx_runtime.jsxs("div", { style: { display: "flex", flexDirection: "column", gap: 6 }, children: [
							react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }, children: [
								react_jsx_runtime.jsx("span", { style: { fontSize: 12, fontWeight: 600, flex: 1 }, children: "识别到 " + snap.addFlow.drafts.length + " 个项目" }),
								react_jsx_runtime.jsx("span", { style: { fontSize: 12, color: snap.addFlow.drafts.some((d) => d.selected && !d.existing) ? C.accent : C.fg3, flex: "none" }, children: "已选 " + snap.addFlow.drafts.filter((d) => d.selected && !d.existing).length }),
								react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { for (const d of state.addFlow.drafts) if (!d.existing) d.selected = true; emit(); }, children: "全选" }),
								react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { for (const d of state.addFlow.drafts) d.selected = false; emit(); }, children: "全不选" }),
							] }),
							snap.addFlow.drafts.map((d, i) => react_jsx_runtime.jsxs("div", {
								key: d.cwd + i,
								style: { display: "flex", flexDirection: "column", gap: 6, background: C.bgDeep, border: "1px solid " + C.border, borderRadius: 8, padding: 10 },
								children: [
									react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8 }, children: [
										react_jsx_runtime.jsx("input", { type: "checkbox", checked: d.selected, disabled: d.existing, onChange: (e) => { d.selected = e.target.checked; emit(); }, style: { accentColor: C.accent, flex: "none" } }),
										react_jsx_runtime.jsx("input", {
											value: d.name,
											onChange: (e) => { d.name = e.target.value; emit(); },
											placeholder: "项目名称",
											style: { flex: 1, minWidth: 0, boxSizing: "border-box", background: C.bg, color: C.fg, border: "1px solid " + C.border, borderRadius: 6, padding: "4px 8px", fontFamily: "inherit", fontSize: 12, lineHeight: 1.5 },
										}),
										react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.accent, border: "1px solid " + C.accent, borderRadius: 999, padding: "0 7px", flex: "none" }, children: d.kind }),
									] }),
									react_jsx_runtime.jsxs("div", { style: { display: "flex", alignItems: "center", gap: 6 }, children: [
										react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.fg3, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }, title: d.cwd, children: d.cwd }),
										d.existing && react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.warn, flex: "none" }, children: "已在配置中" }),
										d.confidence === "llm" && react_jsx_runtime.jsx("span", { style: { fontSize: 11, color: C.fg3, flex: "none" }, children: "AI" }),
									] }),
									react_jsx_runtime.jsx("input", {
										value: d.command,
										onChange: (e) => { d.command = e.target.value; emit(); },
										placeholder: "启动命令（可修改）",
										spellCheck: false,
										style: { width: "100%", boxSizing: "border-box", background: C.bg, color: C.fg, border: "1px solid " + C.border, borderRadius: 6, padding: "4px 8px", fontFamily: "Consolas, monospace", fontSize: 12, lineHeight: 1.5 },
									}),
									react_jsx_runtime.jsx("select", {
										value: d.hotReload,
										onChange: (e) => { d.hotReload = e.target.value; emit(); },
										style: { alignSelf: "flex-start", background: C.bg, color: C.fg, border: "1px solid " + C.border, borderRadius: 6, padding: "4px 8px", fontSize: 12 },
										children: [
											react_jsx_runtime.jsx("option", { value: "flutter", children: "flutter（VM 热重载）" }),
											react_jsx_runtime.jsx("option", { value: "restart", children: "restart（重启进程）" }),
											react_jsx_runtime.jsx("option", { value: "none", children: "none（不支持）" }),
										],
									}),
								],
							})),
							react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: 8, justifyContent: "flex-end" }, children: [
								react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: saveProjects, children: "✓ 保存所选" }),
							] }),
						] }),
					] }),
					snap.editOpen && react_jsx_runtime.jsxs("div", { style: { padding: "0 14px 10px", display: "flex", flexDirection: "column", gap: 6 }, children: [
						react_jsx_runtime.jsx("div", { style: { fontSize: 11.5, color: C.fg3 }, children: "JSON 配置：projects[] 字段为 id / name / cwd / command / hotReload(flutter|restart|none)" }),
						react_jsx_runtime.jsx("textarea", {
							value: snap.configDraft,
							onChange: (e) => { state.configDraft = e.target.value; emit(); },
							spellCheck: false,
							style: { width: "100%", minHeight: 180, boxSizing: "border-box", background: C.bgDeep, color: C.fg, border: "1px solid " + C.border, borderRadius: 8, padding: 8, font: "12px/1.5 Consolas, monospace", resize: "vertical" },
						}),
						snap.draftError && react_jsx_runtime.jsx("div", { style: { fontSize: 12, color: C.error }, children: snap.draftError }),
						react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: 8, justifyContent: "flex-end" }, children: [
							react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { state.editOpen = false; emit(); }, children: "取消" }),
							react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: async () => {
								let cfg;
								try { cfg = JSON.parse(snap.configDraft); } catch (e) { state.draftError = "JSON 解析失败: " + e.message; emit(); return; }
								try {
									await call("/config/save", { config: cfg });
									state.draftError = null;
									state.editOpen = false;
									await refresh();
									emit();
								} catch (e) { state.draftError = String(e?.message || e); emit(); }
							}, children: "保存" }),
						] }),
					] }),
					snap.lastError && react_jsx_runtime.jsx("div", { style: { padding: "6px 14px", fontSize: 12, color: C.error, borderTop: "1px solid " + C.border, wordBreak: "break-all" }, children: snap.lastError }),
					rows.length ? rows : react_jsx_runtime.jsxs("div", { style: { padding: "18px 14px", color: C.fg3, fontSize: 12.5, display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }, children: [
						react_jsx_runtime.jsx("div", { children: scoped && focusedWsPath ? "此工作区暂无项目" : "暂无项目" }),
						react_jsx_runtime.jsx("button", { type: "button", style: btnStyle(false, false), onClick: () => { state.addFlow = { open: true, path: focusedCwd || "", detecting: false, error: null, drafts: [] }; emit(); }, children: "＋ 增加项目（自动识别）" }),
					] }),
					] }),
				] }),
			] });
		}

		// ------------------------------------------------------------------
		// Log box with auto-scroll.
		// ------------------------------------------------------------------
		function LogBox(props) {
			const p = props.project;
			const ref = useRef(null);
			const lines = p.log || [];
			useEffect(() => {
				if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
			}, [lines.length]);
			return react_jsx_runtime.jsx("div", {
				ref,
				style: { background: C.bgDeep, border: "1px solid " + C.border, borderRadius: 8, padding: 8, maxHeight: 170, overflowY: "auto", font: "11.5px/1.55 Consolas, monospace", whiteSpace: "pre-wrap", wordBreak: "break-all", color: C.fg2 },
				children: lines.length ? lines.join("\n") : "（暂无输出）",
			});
		}

		// ------------------------------------------------------------------
		// Plugin body.
		// ------------------------------------------------------------------
		function apply(ctx) {
			ctx.effect(() => ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "river-dev-runner",
				order: 100,
			}, DevRunner)));
		}
		const inject = ["slots"];

		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
