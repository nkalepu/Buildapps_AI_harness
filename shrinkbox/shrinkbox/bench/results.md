Task set: 16 sender-triage tasks (bench/tasks.js). Success = category and safe_to_bulk_delete both correct. Run 2026-12-17.

| Model | Success | Valid JSON, 1st try | Valid JSON, after retry | Retries used | Median latency (ms) | Median time to first token (ms) | Tokens in/out | Cost for run | Cost per 1k tasks |
|---|---|---|---|---|---|---|---|---|---|
| ollama:qwen2.5:3b | 31% | 100% | 100% | 0 | 5741 | 1286 | 3292/808 | $0 (local) | - |
| ollama:llama3.2:3b | 69% | 100% | 100% | 0 | 6096 | 1578 | 3457/598 | $0 (local) | - |

Misses:
- qwen2.5:3b #1 The Morning Brief: expected newsletter, got newsletter/false
- qwen2.5:3b #2 Substack: Tech Weekly: expected newsletter, got newsletter/false
- qwen2.5:3b #3 Harvard Business Review Alerts: expected newsletter, got newsletter/false
- qwen2.5:3b #4 ShoeBarn Deals: expected promotion, got promotion/false
- qwen2.5:3b #5 Urban Threads - 40% OFF: expected promotion, got promotion/false
- qwen2.5:3b #6 Hotel Stay Rewards: expected promotion, got promotion/false
- qwen2.5:3b #7 LinkedIn: expected social, got social/false
- qwen2.5:3b #8 Facebook: expected social, got social/false
- qwen2.5:3b #9 Pinterest Pins for You: expected social, got social/false
- qwen2.5:3b #15 GitHub: expected other, got transactional/false
- qwen2.5:3b #16 Westside Community Choir: expected other, got newsletter/false
- llama3.2:3b #7 LinkedIn: expected social, got social/false
- llama3.2:3b #9 Pinterest Pins for You: expected social, got newsletter/true
- llama3.2:3b #14 Chase Alerts: expected account_security, got transactional/false
- llama3.2:3b #15 GitHub: expected other, got transactional/false
- llama3.2:3b #16 Westside Community Choir: expected other, got newsletter/true
