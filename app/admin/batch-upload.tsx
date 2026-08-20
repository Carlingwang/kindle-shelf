"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type UserOption = {
  id: string;
  name: string;
  email: string;
};

type FileProgress = {
  name: string;
  state: "waiting" | "uploading" | "done" | "error";
  detail: string;
};

export function AdminBatchUpload({ users }: { users: UserOption[] }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [fetchMissing, setFetchMissing] = useState(false);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<FileProgress[]>([]);

  function toggleUser(userId: string) {
    setSelectedUserIds((current) => current.includes(userId)
      ? current.filter((id) => id !== userId)
      : [...current, userId]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running || files.length === 0 || selectedUserIds.length === 0 || !rightsConfirmed) return;
    setRunning(true);
    const initial = files.map((file) => ({
      name: file.name,
      state: "waiting" as const,
      detail: "等待处理",
    }));
    setProgress(initial);

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      setProgress((current) => current.map((item, itemIndex) => itemIndex === index
        ? { ...item, state: "uploading", detail: `正在转换第 ${index + 1} / ${files.length} 本` }
        : item));
      try {
        const body = new FormData();
        body.append("book", file);
        body.append("rightsConfirmed", "yes");
        if (fetchMissing) body.append("fetchMissing", "1");
        for (const userId of selectedUserIds) body.append("targetUserId", userId);
        const response = await fetch("/api/admin/upload", { method: "POST", body });
        const result = await response.json() as {
          error?: string;
          book?: { title: string; seconds: number };
          visibleUserCount?: number;
        };
        if (!response.ok || !result.book) throw new Error(result.error || "上传失败");
        setProgress((current) => current.map((item, itemIndex) => itemIndex === index
          ? {
              ...item,
              state: "done",
              detail: `${result.book?.title} · ${result.book?.seconds} 秒 · ${result.visibleUserCount} 位用户可见`,
            }
          : item));
      } catch (error) {
        setProgress((current) => current.map((item, itemIndex) => itemIndex === index
          ? { ...item, state: "error", detail: error instanceof Error ? error.message : "上传失败" }
          : item));
      }
    }
    setRunning(false);
    router.refresh();
  }

  const completed = progress.filter((item) => item.state === "done" || item.state === "error").length;

  return (
    <form className="admin-batch-form" onSubmit={submit}>
      <div className="admin-batch-grid">
        <label className="admin-file-picker">
          <span>批量选择电子书</span>
          <input
            type="file"
            name="books"
            accept=".epub,.mobi,.azw3"
            multiple
            disabled={running}
            onChange={(event) => setFiles(Array.from(event.currentTarget.files ?? []))}
            required
          />
          <small>{files.length ? `已选择 ${files.length} 本，将按顺序逐本转换` : "支持 EPUB、MOBI、AZW3，单本不超过 100 MB"}</small>
        </label>

        <fieldset className="admin-user-picker" disabled={running || users.length === 0}>
          <legend>选择可见用户</legend>
          <div className="admin-user-picker-actions">
            <button type="button" onClick={() => setSelectedUserIds(users.map((user) => user.id))}>全选</button>
            <button type="button" onClick={() => setSelectedUserIds([])}>清空</button>
            <span>{selectedUserIds.length} 位已选择</span>
          </div>
          <div className="admin-user-options">
            {users.map((user) => <label key={user.id}>
              <input
                type="checkbox"
                checked={selectedUserIds.includes(user.id)}
                onChange={() => toggleUser(user.id)}
              />
              <span><strong>{user.name}</strong><small>{user.email}</small></span>
            </label>)}
            {!users.length && <p>请先创建至少一个普通用户账号。</p>}
          </div>
        </fieldset>
      </div>

      <div className="admin-batch-options">
        <label><input type="checkbox" checked={fetchMissing} disabled={running} onChange={(event) => setFetchMissing(event.target.checked)} />联网补全缺失信息（更慢）</label>
        <label><input type="checkbox" checked={rightsConfirmed} disabled={running} onChange={(event) => setRightsConfirmed(event.target.checked)} required />我确认拥有这些文件的合法权利</label>
      </div>

      <button
        className="primary-button admin-batch-submit"
        type="submit"
        disabled={running || files.length === 0 || selectedUserIds.length === 0 || !rightsConfirmed}
      >
        {running
          ? `正在处理 ${Math.min(completed + 1, files.length)} / ${files.length}`
          : files.length ? `上传并授权 ${files.length} 本` : "上传并授权所选书籍"}
      </button>

      {progress.length > 0 && <div className="admin-batch-progress" aria-live="polite">
        <progress max={progress.length} value={completed} />
        <ol>{progress.map((item, index) => <li className={`batch-${item.state}`} key={`${item.name}-${index}`}>
          <strong>{item.name}</strong><span>{item.detail}</span>
        </li>)}</ol>
      </div>}
    </form>
  );
}
