"use client";

import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

export function PerformanceChart({ attempts }: { attempts: { score: number | null; submitted_at: string }[] }) {
  const data = attempts.map((a) => ({
    date: new Date(a.submitted_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
    score: a.score ?? 0,
  }));
  if (data.length === 0) {
    return <p className="py-10 text-center text-sm text-slate-400">Take mock tests to see your performance trend.</p>;
  }
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
        <YAxis tick={{ fontSize: 11 }} />
        <Tooltip />
        <Line type="monotone" dataKey="score" stroke="#1f6feb" strokeWidth={2} dot={{ r: 3 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}
