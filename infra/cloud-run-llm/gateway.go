package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	defaultMaxBodyBytes   = 256 * 1024
	defaultMaxPromptBytes = 200 * 1024
	backendWaitTimeout    = 230 * time.Second
)

type gateway struct {
	model      string
	maxTokens  int
	maxBody    int64
	maxPrompt  int
	backendURL string
	client     *http.Client
}

type chatRequest struct {
	Model     string            `json:"model"`
	Messages  []json.RawMessage `json:"messages"`
	MaxTokens int               `json:"max_tokens"`
	Stream    bool              `json:"stream"`
}

func main() {
	model := strings.TrimSpace(os.Getenv("MODEL_ALIAS"))
	if model == "" {
		log.Fatal("MODEL_ALIAS is required")
	}
	modelPath := strings.TrimSpace(os.Getenv("MODEL_PATH"))
	if modelPath == "" {
		modelPath = "/models/model.gguf"
	}
	port := envInt("PORT", 8080, 1, 65535)
	llamaPort := envInt("LLAMA_PORT", 8081, 1, 65535)
	ctxSize := envInt("LLAMA_CTX_SIZE", 4096, 512, 32768)
	maxTokens := envInt("LLAMA_MAX_TOKENS", 800, 1, 800)
	threads := envInt("LLAMA_THREADS", 2, 1, 32)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	cmd := exec.CommandContext(ctx, "/app/llama-server", "--model", modelPath,
		"--host", "127.0.0.1", "--port", strconv.Itoa(llamaPort), "--ctx-size", strconv.Itoa(ctxSize),
		"--n-predict", strconv.Itoa(maxTokens), "--threads", strconv.Itoa(threads), "--parallel", "1",
		"--alias", model, "--no-webui")
	// Model/server output can include request or model details. Keep it out of Cloud Logging.
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		log.Fatal("failed to start local inference runtime")
	}
	go func() {
		_ = cmd.Wait()
		stop()
	}()

	server := &gateway{model: model, maxTokens: maxTokens, maxBody: defaultMaxBodyBytes,
		maxPrompt: defaultMaxPromptBytes, backendURL: fmt.Sprintf("http://127.0.0.1:%d", llamaPort),
		client: &http.Client{Timeout: 210 * time.Second}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", server.health)
	mux.HandleFunc("GET /ready", server.ready)
	mux.HandleFunc("GET /models", server.models)
	mux.HandleFunc("GET /v1/models", server.models)
	mux.HandleFunc("POST /v1/chat/completions", server.chatCompletions)
	httpServer := &http.Server{Addr: fmt.Sprintf(":%d", port), Handler: mux,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
		WriteTimeout: 220 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 * 1024}

	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdown)
	}()
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal("gateway server failed")
	}
}

func (g *gateway) health(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "alive"})
}

func (g *gateway) ready(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed")
		return
	}
	request, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if !g.backendReady(request) {
		writeError(w, http.StatusServiceUnavailable, "model_loading")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (g *gateway) models(w http.ResponseWriter, r *http.Request) {
	if !g.backendReady(r.Context()) {
		writeError(w, http.StatusServiceUnavailable, "model_loading")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"object": "list", "data": []map[string]any{{
		"id": g.model, "object": "model", "created": time.Now().Unix(), "owned_by": "socialai",
	}}})
}

func (g *gateway) chatCompletions(w http.ResponseWriter, r *http.Request) {
	if r.ContentLength > g.maxBody {
		writeError(w, http.StatusRequestEntityTooLarge, "request_too_large")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, g.maxBody)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "request_too_large")
		return
	}
	var input chatRequest
	if err := json.Unmarshal(body, &input); err != nil || len(input.Messages) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_chat_request")
		return
	}
	if input.Model != g.model {
		writeError(w, http.StatusBadRequest, "model_not_available")
		return
	}
	if input.Stream {
		writeError(w, http.StatusBadRequest, "streaming_not_supported")
		return
	}
	if input.MaxTokens < 1 || input.MaxTokens > g.maxTokens {
		writeError(w, http.StatusBadRequest, "max_tokens_out_of_range")
		return
	}
	if len(input.Messages) > 32 {
		writeError(w, http.StatusBadRequest, "too_many_messages")
		return
	}
	promptBytes := 0
	for _, message := range input.Messages {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(message, &fields); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_message")
			return
		}
		var content string
		if err := json.Unmarshal(fields["content"], &content); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_message_content")
			return
		}
		promptBytes += len(content)
		if promptBytes > g.maxPrompt {
			writeError(w, http.StatusRequestEntityTooLarge, "prompt_too_large")
			return
		}
	}

	request, cancel := context.WithTimeout(r.Context(), backendWaitTimeout)
	defer cancel()
	if !g.backendReady(request) {
		writeError(w, http.StatusServiceUnavailable, "model_not_ready")
		return
	}
	upstream, err := http.NewRequestWithContext(request, http.MethodPost, g.backendURL+"/v1/chat/completions", strings.NewReader(string(body)))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_chat_request")
		return
	}
	upstream.Header.Set("Content-Type", "application/json")
	response, err := g.client.Do(upstream)
	if err != nil {
		writeError(w, http.StatusBadGateway, "inference_unavailable")
		return
	}
	defer response.Body.Close()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(response.StatusCode)
	_, _ = io.Copy(w, io.LimitReader(response.Body, 2*1024*1024))
}

func (g *gateway) backendReady(ctx context.Context) bool {
	checkContext, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(checkContext, http.MethodGet, g.backendURL+"/health", nil)
	if err != nil {
		return false
	}
	response, err := g.client.Do(request)
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode == http.StatusOK
}

func writeError(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, status, map[string]any{"error": map[string]any{"message": code, "type": "invalid_request_error", "code": status}})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func envInt(key string, fallback, minimum, maximum int) int {
	value, err := strconv.Atoi(os.Getenv(key))
	if err != nil || value < minimum || value > maximum {
		return fallback
	}
	return value
}
