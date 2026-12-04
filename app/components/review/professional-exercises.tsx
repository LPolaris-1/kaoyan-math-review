"use client";

import { useMemo, useState, type FormEvent } from "react";
import { InlineMathMarkdown } from "../inline-math-markdown";
import { MarkdownContent } from "../markdown-content";
import "./professional-exercises.css";

export type ProfessionalExerciseInput = {
  course: string;
  chapter: string;
  title: string;
  question: string;
  solution: string;
  answer: string;
  pitfalls: string;
};

export type ProfessionalExerciseItem = ProfessionalExerciseInput & {
  id: string;
  date: string;
};

export type ProfessionalPendingItem = {
  id: string;
  title: string;
  status: "pending" | "failed";
  error?: string;
};

type Props = {
  items: ProfessionalExerciseItem[];
  pending: ProfessionalPendingItem[];
  onCreate: (input: ProfessionalExerciseInput) => Promise<void>;
  loading?: boolean;
};

const emptyInput: ProfessionalExerciseInput = {
  course: "", chapter: "", title: "", question: "", solution: "", answer: "", pitfalls: "",
};

const fields: { key: keyof ProfessionalExerciseInput; label: string; multiline?: boolean; optional?: boolean }[] = [
  { key: "course", label: "课程" },
  { key: "chapter", label: "章节" },
  { key: "title", label: "题目名称" },
  { key: "question", label: "题干", multiline: true },
  { key: "solution", label: "解题过程", multiline: true },
  { key: "answer", label: "答案", multiline: true },
  { key: "pitfalls", label: "易错点", multiline: true, optional: true },
];

function exerciseMarkdown(item: ProfessionalExerciseInput) {
  return `## 题干\n\n${item.question}\n\n## 解题过程\n\n${item.solution}\n\n## 答案\n\n${item.answer}${item.pitfalls.trim() ? `\n\n## 易错点\n\n${item.pitfalls}` : ""}`;
}

function ExerciseCard({ item }: { item: ProfessionalExerciseItem }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="professional-card" onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary>
        <span className="professional-card-meta">{item.course} · {item.chapter}</span>
        <strong><InlineMathMarkdown value={item.title} /></strong>
        <span className="professional-card-hint">展开题目与解答</span>
      </summary>
      {opened && <div className="professional-card-content"><MarkdownContent value={exerciseMarkdown(item)} /></div>}
    </details>
  );
}

export function ProfessionalExercises({ items, pending, onCreate, loading = false }: Props) {
  const [date, setDate] = useState("");
  const [course, setCourse] = useState("全部");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<ProfessionalExerciseInput>(emptyInput);
  const [formOpen, setFormOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const days = useMemo(() => Array.from(new Set(items.map((item) => item.date))).sort((a, b) => b.localeCompare(a)), [items]);
  const selectedDate = days.includes(date) ? date : days[0] ?? "";
  const dayItems = useMemo(() => items.filter((item) => item.date === selectedDate), [items, selectedDate]);
  const courses = useMemo(() => Array.from(new Set(dayItems.map((item) => item.course))).sort(), [dayItems]);
  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return dayItems.filter((item) => (course === "全部" || item.course === course) &&
      (!term || `${item.title} ${item.course} ${item.chapter} ${item.question}`.toLocaleLowerCase().includes(term)));
  }, [dayItems, course, search]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError("");
    setNotice("");
    const missing = fields.find((field) => !field.optional && !form[field.key].trim());
    if (missing) { setError(`请填写${missing.label}。`); return; }
    setSaving(true);
    try {
      await onCreate(form);
      setForm(emptyInput);
      setPreview(false);
      setNotice("已提交，正在等待同步到 Obsidian；同步确认后会显示在题目列表。" );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "提交失败，请稍后重试。" );
    } finally { setSaving(false); }
  }

  return (
    <section className="rolling-section professional-exercises" aria-label="专业课计算题">
      <div className="section-heading professional-heading">
        <div><p className="section-kicker">PROFESSIONAL / 专业课</p><h2>专业课计算题</h2></div>
        <p>按录入日期浏览；题目不会加入每日数学复习队列。</p>
        <button type="button" className="professional-primary" aria-expanded={formOpen} onClick={() => setFormOpen(!formOpen)}>{formOpen ? "收起录入" : "录入计算题"}</button>
      </div>

      {formOpen && <form className="professional-form" onSubmit={submit}>
        <h3>录入计算题</h3>
        <p>题干、解题过程和答案支持 Markdown 与 LaTeX。</p>
        <div className="professional-fields">
          {fields.map(({ key, label, multiline, optional }) => <label key={key}>
            <span>{label}{optional ? "（选填）" : ""}</span>
            {multiline
              ? <textarea value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} required={!optional} rows={key === "answer" ? 3 : 5} />
              : <input value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} required={!optional} />}
          </label>)}
        </div>
        <div className="professional-form-actions">
          <button type="button" className="professional-secondary" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? "隐藏预览" : "预览公式与内容"}</button>
          <button type="submit" className="professional-primary" disabled={saving}>{saving ? "提交中…" : "提交并等待同步"}</button>
        </div>
        {error && <p className="professional-error" role="alert">{error}</p>}
        {preview && <div className="professional-preview"><h4>预览</h4><MarkdownContent value={exerciseMarkdown(form)} /></div>}
      </form>}
      {notice && <p className="professional-notice" role="status">{notice}</p>}
      {pending.length > 0 && <section className="professional-pending" aria-label="同步状态"><h3>同步状态</h3>{pending.map((item) => <p key={item.id}><strong>{item.title}</strong> · {item.status === "failed" ? `同步失败${item.error ? `：${item.error}` : "，请检查同步服务"}` : "等待同步到 Obsidian"}</p>)}</section>}

      <section className="date-strip" aria-label="专业课题目录入日期">
        {days.map((day) => <button type="button" key={day} className={`date-chip ${day === selectedDate ? "is-active" : ""}`} onClick={() => { setDate(day); setCourse("全部"); }}><span>{day}</span><b>{items.filter((item) => item.date === day).length}</b></button>)}
        {!days.length && <div className="empty-date">{loading ? "正在加载专业课题目…" : "还没有已同步的专业课计算题。"}</div>}
      </section>

      {selectedDate && <>
        <section className="stat-grid professional-stat-grid"><div className="stat-card stat-card-accent"><span>当日题目</span><strong>{dayItems.length}</strong><small>道</small></div><div className="stat-card"><span>覆盖课程</span><strong>{courses.length}</strong><small>门</small></div></section>
        <div className="toolbar professional-toolbar"><div className="filters">{["全部", ...courses].map((name) => <button type="button" key={name} className={course === name ? "filter-active" : ""} onClick={() => setCourse(name)}>{name}</button>)}</div><label className="search-box"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索题目、课程或章节" aria-label="搜索专业课题目" /></label></div>
        <div className="professional-list">{visible.map((item) => <ExerciseCard key={item.id} item={item} />)}{!visible.length && <div className="empty-card">没有匹配的题目，试试其他筛选条件。</div>}</div>
      </>}
    </section>
  );
}
