"use client";

import { useState, useCallback, useRef } from "react";

export interface ToolInvocation {
  toolName: string;
  toolCallId: string;
  state: "call" | "result";
  args: any;
  result?: any;
}

export interface MistralMessagePart {
  type: "text" | "tool-invocation";
  text?: string;
  toolInvocation?: ToolInvocation;
}

export interface MistralMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts: MistralMessagePart[];
}

export function useMistralChat({
  api,
  sandboxId,
  onError,
}: {
  api: string;
  sandboxId: string | null;
  onError?: (error: Error) => void;
}) {
  const [messages, setMessages] = useState<MistralMessage[]>([]);
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<"ready" | "streaming">("ready");
  const abortControllerRef = useRef<AbortController | null>(null);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setInput(e.target.value);
  }, []);

  const stop = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setStatus("ready");
  }, []);

  const append = useCallback(async ({ role, content }: { role: "user"; content: string }) => {
    const userMessage: MistralMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content,
      parts: [{ type: "text", text: content }],
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setStatus("streaming");

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const assistantMessage: MistralMessage = {
      id: `assistant-${Date.now()}`,
      role: "assistant",
      content: "",
      parts: [],
    };

    setMessages((prev) => [...prev, assistantMessage]);

    try {
      const allMessages = [...messages, userMessage].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const response = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: allMessages,
          sandboxId,
          requestId: `req-${Date.now()}`,
        }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP error: ${response.status}`);
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error("No reader available");

      const decoder = new TextDecoder();
      let buffer = "";
      let currentText = "";
      const toolCalls = new Map<string, { toolName: string; args: string; state: "call" | "result"; result?: any }>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;

          try {
            const event = JSON.parse(line);

            switch (event.type) {
              case "text-delta":
                currentText += event.delta;
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  if (last.role === "assistant") {
                    const parts = [...last.parts];
                    const lastPart = parts[parts.length - 1];
                    if (lastPart?.type === "text") {
                      parts[parts.length - 1] = { type: "text", text: currentText };
                    } else {
                      parts.push({ type: "text", text: currentText });
                    }
                    updated[updated.length - 1] = { ...last, content: currentText, parts };
                  }
                  return updated;
                });
                break;

              case "tool-call-start":
                toolCalls.set(event.toolCallId, { toolName: "", args: "", state: "call" });
                break;

              case "tool-name-delta":
                const tc = toolCalls.get(event.toolCallId);
                if (tc) {
                  tc.toolName = event.toolName;
                }
                break;

              case "tool-argument-delta":
                const tc2 = toolCalls.get(event.toolCallId);
                if (tc2) {
                  tc2.args += event.delta;
                }
                break;

              case "tool-input-available":
                const tc3 = toolCalls.get(event.toolCallId);
                if (tc3) {
                  tc3.toolName = event.toolName;
                  try {
                    const parsedArgs = typeof event.input === "string" ? JSON.parse(event.input) : event.input;
                    setMessages((prev) => {
                      const updated = [...prev];
                      const last = updated[updated.length - 1];
                      if (last.role === "assistant") {
                        const parts = [...last.parts];
                        parts.push({
                          type: "tool-invocation",
                          toolInvocation: {
                            toolName: event.toolName,
                            toolCallId: event.toolCallId,
                            state: "call",
                            args: parsedArgs,
                          },
                        });
                        updated[updated.length - 1] = { ...last, parts };
                      }
                      return updated;
                    });
                  } catch (e) {
                    console.error("Failed to parse tool args:", e);
                  }
                }
                break;

              case "tool-result":
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated[updated.length - 1];
                  if (last.role === "assistant") {
                    const parts: MistralMessagePart[] = last.parts.map((p) => {
                      if (
                        p.type === "tool-invocation" &&
                        p.toolInvocation &&
                        p.toolInvocation.toolCallId === event.toolCallId
                      ) {
                        return {
                          type: "tool-invocation" as const,
                          toolInvocation: {
                            toolName: p.toolInvocation.toolName,
                            toolCallId: p.toolInvocation.toolCallId,
                            args: p.toolInvocation.args,
                            state: "result" as const,
                            result: event.result,
                          },
                        };
                      }
                      return p;
                    });
                    updated[updated.length - 1] = { ...last, parts };
                  }
                  return updated;
                });
                currentText = "";
                break;

              case "finish":
              case "error":
                break;
            }
          } catch (e) {
            console.error("Failed to parse event:", line, e);
          }
        }
      }
    } catch (error: any) {
      if (error.name !== "AbortError") {
        console.error("Chat error:", error);
        onError?.(error);
      }
    } finally {
      setStatus("ready");
      abortControllerRef.current = null;
    }
  }, [api, sandboxId, messages, onError]);

  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    append({ role: "user", content: input });
  }, [input, append]);

  return {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    status,
    stop,
    append,
    setMessages,
  };
}
