# HR Agent — Evaluation Log

## EVAL-001 — Response Repetition and Completeness

**Date:** 2026-12-23  
**Component:** Resume Assessment  
**Evaluation Type:** Manual Evaluation  
**Category:** Reliability and Output Quality

### 1. Problem

The model repeatedly generated the first job requirement instead of analyzing all six requirements.

### 2. Input

- Job description: `data/job_description.txt`
- Candidate resume: `data/resume.txt`

### 3. Baseline Configuration

- Model: Qwen3.5 9B
- Maximum output tokens: 2000

### 4. Actual Output — Failed

Excerpt from the actual response:

```ts
| At least 3 years of Python experience
| At least 3 years of Python experience
| At least 3 years of Python experience
| At least 3 years of Python experience
```

The model repeatedly generated the same requirement and failed to cover the remaining requirements.

**Result: FAIL**

### 5. Expected Output

The response should analyze each requirement exactly once:

1. Python
2. FastAPI
3. PostgreSQL
4. REST APIs
5. Docker
6. Unit Testing

### 6. Corrective Action

- Changed the model to Gemma 4 2B.
- Set the reasoning budget to 300 tokens.

### 7. Actual Output — After Changes

Excerpt from the successful response:

```text
At least 3 years of Python experience | matched
Experience with FastAPI | matched
Knowledge of PostgreSQL | matched
Experience with REST APIs | matched
Basic knowledge of Docker | matched
Experience with unit testing | matched
```

**Result: PASS — Repetition and Completeness**

### 8. Limitations

- Multiple configuration variables changed simultaneously.
- The exact root cause has not been isolated.
- Semantic accuracy requires separate evaluation.
- Output excerpts have been shortened for readability.

### 9. Automation Status

Pending.
