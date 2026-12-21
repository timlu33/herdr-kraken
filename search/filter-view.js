import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { theme } from "herdr";

const sections = [
  ["People", ["author", "email", "committer"]], ["Branches", ["branch", "first-parent"]],
  ["Commit Range", ["range"]], ["Dates", ["after", "before"]], ["Files & Paths", ["file", "path", "ext"]],
  ["Commit Type", ["is"]], ["Change Type", ["change"]], ["Text & SHA", ["text", "message", "subject", "sha"]],
  ["Code Search", ["code", "diff"]],
];
const labels = {
  author: "Author", email: "Author Email", committer: "Committer", branch: "Branch", range: "Range", "first-parent": "First Parent Only",
  after: "From", before: "Through", file: "File / Glob", path: "Folder", ext: "Extension", is: "Commit Type", change: "Change Type",
  text: "Text", message: "Full Message", subject: "Subject", sha: "Commit SHA",
  code: "Literal · -S", diff: "Changed lines · -G",
};
const examples = {
  author: "Enter an author name or choose from the list.", email: "Enter an author email or choose from the list.",
  committer: "Enter a committer name or choose from the list.", branch: "Choose a branch to search its reachable history. This replaces a range.",
  file: "File name, relative path or glob: Login.kt, app/Login.kt, **/*ViewModel.kt",
  path: "Folder relative to the repository root, e.g. app/src/main", ext: "File extension without a leading dot, e.g. kt",
  text: "Search for a phrase in the commit message.", message: "Search the subject and body of each commit.",
  subject: "Search just the first line of each commit message.", sha: "Enter a commit SHA or a prefix of at least 4 digits.",
  code: "Case-sensitive literal. Match files where the number of occurrences changed.",
  diff: "Case-sensitive POSIX extended regex. Match an added or deleted line.",
};
const choices = {
  is: { merge: "Merge", root: "Root", unpublished: "Unpublished", revert: "Revert", stash: "Stash" },
  change: { added: "Added", modified: "Modified", deleted: "Deleted", renamed: "Renamed", copied: "Copied", type: "Type Changed" },
};
const presets = ["Any Date", "Today", "Yesterday", "Last 7 Days", "Last 30 Days", "This Month", "Last Month", "This Year"];
const line = () => h_flex().flex_none().items_center().gap(8);
const wrap = () => h_flex().flex_none().flex_wrap().gap(6);
const text = (s, c) => div().min_w(0).truncate().text_color(c).child(s);
const note = (s, c) => div().flex_none().text_color(c).child(s);
const stop = (_, cx) => cx.stop_propagation();
const selected = (f, key, value, not = false) => f.draft.some(c => c.key === key && c.value === value && c.not === not);

function button(t, id, label, action, active = false, color = t.accent) {
  return div().id(`filter-${id}`).flex_none().rounded(5).px(9).py(6).border_1().border_color(active ? color : t.border)
    .text_color(active ? color : t.foreground).when(active, el => el.bg(t.selected).font_semibold())
    .cursor_pointer().hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click((_, cx) => action(cx)).child(label);
}

function field(t, input) {
  return div().min_w(0).flex_1().px(9).py(5).rounded(6).border_1().border_color(t.input).bg(t.raised)
    .child(Input.new(input).w_full().h(22).text_color(t.foreground));
}

function navigation(f, t) {
  return v_flex().w(170).flex_none().id("filter-sections").overflow_y_scrollbar().p(10).gap(4).bg(t.chrome)
    .children(sections.map(([title, keys]) => {
      const count = f.draft.filter(c => keys.includes(c.key)).length, active = keys.includes(f.key);
      return line().id(`filter-section-${keys[0]}`).rounded(5).h(36).px(9).cursor_pointer().hover(s => s.bg(t.hover))
        .when(active, el => el.bg(t.selected).font_semibold()).on_mouse_down("left", stop)
        .on_click((_, cx) => f.action("key", cx, keys[0])).child(text(title, active ? t.accent : t.foreground).flex_1())
        .when(count > 0, el => el.child(text(String(count), t.accent)));
    }));
}

function review(f, t) {
  return v_flex().w(300).flex_none().min_h(0).border_l(1).border_color(t.border)
    .child(line().h(52).px(12).child(text(`Selected (${f.draft.length})`, t.foreground).font_semibold().flex_1())
      .child(button(t, "reset", "Clear All", cx => f.action("clear", cx))))
    .child(v_flex().id("filter-selection").flex_1().min_h(0).overflow_y_scrollbar().px(12).gap(6)
      .when(!f.draft.length, el => el.child(note("No filters selected", t.muted)))
      .children(f.draft.map((c, index) => {
        const label = (c.not ? "Exclude · " : "") + labels[c.key];
        const value = choices[c.key]?.[c.value] ?? c.value;
        return line().h(54).px(9).bg(t.surface).rounded(6)
          .child(v_flex().flex_1().min_w(0).gap(3).id(`filter-selection-${index}`).tooltip(`${label}: ${value}`)
            .child(text(label, c.not ? t.ansi1 : t.accent).text_size(11)).child(text(value, t.foreground)))
          .child(button(t, `remove-${index}`, "×", cx => f.action("remove", cx, c)).tooltip("Remove filter"));
      })))
    .child(note("Match any included value in a field. Different fields must all match. Exclusions remove matches.", t.muted).text_size(11).p(14));
}

function choiceRows(f, t) {
  const key = f.key;
  return v_flex().id("filter-choices").flex_1().min_h(0).overflow_y_scrollbar().gap(8)
    .child(line().child(button(t, "any", key === "is" ? "All Commits" : "All Changes", cx => f.action("clear", cx, [key]),
      !f.draft.some(c => c.key === key))))
    .children(Object.entries(choices[key]).map(([value, label]) => line().h(48).border_b(1).border_color(t.border)
      .child(text(label, t.foreground).flex_1()).children([false, true].map(not => button(t, `${key}-${value}-${not}`, not ? "Exclude" : "Include",
        cx => f.action("toggle", cx, { key, value, not }), selected(f, key, value, not), not ? t.ansi1 : t.accent)))))
    .child(note("Select an option again to remove it.", t.muted))
    .when(key === "is", el => el.child(note("Unpublished uses a local branch’s upstream. Search for stashes without a branch or range.", t.muted)));
}

function dates(f, t) {
  return v_flex().id("filter-dates").flex_1().min_h(0).overflow_y_scrollbar().gap(14)
    .child(wrap().children(presets.map(name => button(t, `date-${name}`, name, cx => f.action("preset", cx, name)))))
    .child(note("Custom Range", t.foreground).font_semibold())
    .child(line().child(text("From", t.muted).w(70)).child(field(t, f.start)))
    .child(line().child(text("Through", t.muted).w(70)).child(field(t, f.end)))
    .child(note("Local committer dates, inclusive. Use YYYY-MM-DD and leave either end blank for an open range.", t.muted));
}

function suggestionList(f, t) {
  const rows = f.visible, data = f.cache[f.source], id = "filter-options";
  if (!rows.length) return note(data.error || (data.loading ? "Loading suggestions…" : "No matching suggestions"), data.error ? t.ansi1 : t.muted);
  const value = row => row.ref ?? (f.key === "email" ? row.email : row.name);
  return div().relative().flex_1().min_h(0)
    .child(v_virtual_list(id, rows.length, 32, i => String(i), range => rows.slice(range.start, range.end).map(r => {
      const active = f.key === "range" ? f[f.target].value() === r.ref : selected(f, f.key, value(r), f.not);
      return line().h(32).px(8).rounded(5).cursor_pointer().hover(s => s.bg(t.hover)).when(active, el => el.bg(t.selected))
        .child(text(r.label, active ? t.accent : t.foreground).flex_1()).child(text(active ? "✓" : "+", t.muted));
    })).size_full().track_scroll(f.scroll).on_item_click((key, cx) => {
      if (f.visible === rows) f.action("pick", cx, value(rows[Number(key)]));
    }))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function refs(f, t) {
  const kinds = [["", "All"], ["heads", "Local"], ["remotes", "Remote"]];
  if (f.key === "range") kinds.push(["tags", "Tags"]);
  return line().children(kinds.map(([kind, name]) => button(t, `kind-${kind}`, name, cx => f.action("kind", cx, kind), f.kind === kind)))
    .child(div().flex_1()).child(text(`${f.visible.length} shown`, t.muted));
}

function range(f, t) {
  return v_flex().flex_1().min_h(0).gap(10)
    .child(note("Commits reachable from To but not From. Enter a SHA, HEAD or ref. Setting a range replaces branch filters.", t.muted))
    .children(["start", "end"].map(target => line().child(text(target === "start" ? "From" : "To", t.muted).w(45))
      .child(field(t, f[target])).child(button(t, `pick-${target}`, target === "start" ? "Pick From" : "Pick To",
        cx => f.action("target", cx, target), f.target === target))))
    .child(line().child(text(`Find refs for ${f.target === "start" ? "From" : "To"}`, t.muted)).child(field(t, f.input))
      .child(button(t, "head", "Use HEAD", cx => f.action("pick", cx, "HEAD"))))
    .child(refs(f, t)).child(suggestionList(f, t));
}

function entry(f, t, keys) {
  const key = f.key, branch = key === "branch", people = keys[0] === "author";
  return v_flex().flex_1().min_h(0).gap(12)
    .when(!branch, el => el.child(wrap().children(keys.map(k => button(t, `field-${k}`, labels[k], cx => f.action("key", cx, k), key === k)))))
    .when(people, el => el.child(line().child(button(t, "all-people", "All Authors", cx => f.action("clear", cx, keys)))
      .when(key === "author", row => row.child(button(t, "me", "Me", cx => f.action("pick", cx, "me"), selected(f, "author", "me", f.not))))))
    .when(branch, el => el.child(wrap()
      .child(button(t, "all-branches", "All Branches", cx => f.action("clear", cx, ["branch", "range"]), !f.draft.some(c => c.key === "branch" || c.key === "range")))
      .child(button(t, "current", "Current Branch", cx => f.action("pick", cx, "current"), selected(f, "branch", "current", f.not)))
      .child(button(t, "parent", labels["first-parent"], cx => f.action("toggle", cx, { key: "first-parent", value: "true", not: false }), selected(f, "first-parent", "true")))))
    .child(note(examples[key], t.muted))
    .when(keys[0] === "code", el => el.child(note("Code searches are not added to recent history.", t.muted)))
    .child(line().children([false, true].map(not => button(t, `not-${not}`, not ? "Exclude" : "Include", cx => f.action("not", cx, not),
      f.not === not, not ? t.ansi1 : t.accent))).child(field(t, f.input)).child(button(t, "add", "Add", cx => f.action("add", cx), true)))
    .when(branch, el => el.child(refs(f, t)))
    .when(!!f.source, el => el.child(suggestionList(f, t)));
}

export function filterView(v) {
  const t = theme(), f = v.filters, [title, keys] = sections.find(([, keys]) => keys.includes(f.key));
  return v_flex().id("search-filters").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(12)
    .track_focus(v.handle).on_key_down((e, cx) => {
      if (e.key === "escape") { cx.stop_propagation(); v.cancelFilters(cx); }
    })
    .child(line().h(46).px(16).bg(t.chrome).child(note("Advanced Search  /  Filters", t.foreground).font_semibold().text_size(15))
      .child(text(v.ctx.root, t.muted).flex_1()))
    .child(h_flex().flex_1().min_h(0).child(navigation(f, t))
      .child(v_flex().flex_1().min_w(0).min_h(0).p(18).gap(14).child(note(title, t.foreground).font_semibold().text_size(14))
        .child(f.key === "after" ? dates(f, t) : f.key === "range" ? range(f, t) : choices[f.key] ? choiceRows(f, t) : entry(f, t, keys)))
      .child(review(f, t)))
    .child(line().px(16).h(56).border_t(1).border_color(t.border)
      .child(text(v.error || "Apply updates the query. Run Search to see results.", v.error ? t.ansi1 : t.muted).flex_1()
        .when(!!v.error, el => el.id("filter-error").tooltip(v.error)))
      .child(button(t, "cancel", "Cancel", cx => v.cancelFilters(cx)))
      .child(button(t, "apply", "Apply Filters", cx => f.action("apply", cx), true)));
}
