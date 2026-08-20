import os from "node:os";

export type LoadLevel = "clear" | "moderate" | "busy";

export type LoadStatus = {
  level: LoadLevel;
  label: string;
  detail: string;
  activeConversions: number;
  oneMinuteLoad: number;
  loadRatio: number;
};

const globalLoad = globalThis as typeof globalThis & {
  kindleActiveConversions?: number;
  kindleConversionTail?: Promise<void>;
};

export function getActiveConversions() {
  return Math.max(0, globalLoad.kindleActiveConversions ?? 0);
}

export async function withTrackedConversion<T>(operation: () => Promise<T>): Promise<T> {
  globalLoad.kindleActiveConversions = getActiveConversions() + 1;
  const previous = globalLoad.kindleConversionTail ?? Promise.resolve();
  let releaseQueue!: () => void;
  globalLoad.kindleConversionTail = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  try {
    await previous;
    return await operation();
  } finally {
    globalLoad.kindleActiveConversions = Math.max(0, getActiveConversions() - 1);
    releaseQueue();
  }
}

export function getLoadStatus(): LoadStatus {
  const activeConversions = getActiveConversions();
  const oneMinuteLoad = Number(os.loadavg()[0].toFixed(2));
  const cpuCount = Math.max(1, os.availableParallelism?.() ?? os.cpus().length);
  const loadRatio = Number((oneMinuteLoad / cpuCount).toFixed(2));

  if (activeConversions >= 2 || loadRatio >= 1) {
    return {
      level: "busy",
      label: "访问繁忙",
      detail: activeConversions ? `${activeConversions} 个转换任务正在处理` : "服务器负载较高，请稍后上传",
      activeConversions,
      oneMinuteLoad,
      loadRatio,
    };
  }
  if (activeConversions === 1 || loadRatio >= 0.55) {
    return {
      level: "moderate",
      label: "正在处理",
      detail: activeConversions ? "已有 1 个转换任务，浏览和下载仍可使用" : "当前访问量稍高",
      activeConversions,
      oneMinuteLoad,
      loadRatio,
    };
  }
  return {
    level: "clear",
    label: "访问通畅",
    detail: "当前可以正常上传、浏览和下载",
    activeConversions,
    oneMinuteLoad,
    loadRatio,
  };
}
