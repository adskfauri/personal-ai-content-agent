package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func testGateway() *gateway {
	return &gateway{model: "qwen3-4b", maxTokens: 800, maxBody: 1024, maxPrompt: 64, backendURL: "http://127.0.0.1:1",
		client: &http.Client{}}
}

func TestChatRejectsWrongModelTokenCountAndStreaming(t *testing.T) {
	cases := []struct {
		name string
		body string
		code string
	}{
		{"wrong model", `{"model":"other","messages":[{"role":"user","content":"hi"}],"max_tokens":20}`, "model_not_available"},
		{"too many output tokens", `{"model":"qwen3-4b","messages":[{"role":"user","content":"hi"}],"max_tokens":801}`, "max_tokens_out_of_range"},
		{"streaming", `{"model":"qwen3-4b","messages":[{"role":"user","content":"hi"}],"max_tokens":20,"stream":true}`, "streaming_not_supported"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(test.body))
			response := httptest.NewRecorder()
			testGateway().chatCompletions(response, request)
			if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), test.code) {
				t.Fatalf("got %d %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestChatRejectsOversizedPromptBeforeBackendCall(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions",
		strings.NewReader(`{"model":"qwen3-4b","messages":[{"role":"user","content":"this prompt is longer than sixty-four bytes in this test because it contains enough extra characters"}],"max_tokens":20}`))
	response := httptest.NewRecorder()
	testGateway().chatCompletions(response, request)
	if response.Code != http.StatusRequestEntityTooLarge || !strings.Contains(response.Body.String(), "prompt_too_large") {
		t.Fatalf("got %d %s", response.Code, response.Body.String())
	}
}

func TestReadyReportsLoadingWhileModelHealthIsUnavailable(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/ready", nil)
	response := httptest.NewRecorder()
	testGateway().ready(response, request)
	if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "model_loading") {
		t.Fatalf("got %d %s", response.Code, response.Body.String())
	}
}

func TestChatProxiesOnlyAfterBackendReadyAndReturnsCompatibleResponse(t *testing.T) {
	const completion = `{"model":"qwen3-4b","messages":[{"role":"user","content":"안녕하세요"}],"max_tokens":20}`
	var completionCalls int
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/health":
			w.WriteHeader(http.StatusOK)
		case "/v1/chat/completions":
			completionCalls++
			var received map[string]any
			if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
				t.Errorf("decode backend request: %v", err)
			}
			if received["model"] != "qwen3-4b" {
				t.Errorf("model not preserved: %#v", received["model"])
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"안녕하세요!"}}]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer backend.Close()

	g := testGateway()
	g.backendURL = backend.URL
	g.maxBody = 1024
	g.maxPrompt = 128
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(completion))
	response := httptest.NewRecorder()
	g.chatCompletions(response, request)

	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "안녕하세요!") {
		t.Fatalf("got %d %s", response.Code, response.Body.String())
	}
	if completionCalls != 1 {
		t.Fatalf("expected one inference call, got %d", completionCalls)
	}
}

func TestChatRejectsOversizedRequestBody(t *testing.T) {
	g := testGateway()
	g.maxBody = 16
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(strings.Repeat("x", 64)))
	response := httptest.NewRecorder()
	g.chatCompletions(response, request)
	if response.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("got %d %s", response.Code, response.Body.String())
	}
}
