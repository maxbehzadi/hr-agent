"""Live synthetic end-to-end smoke. No LLM judge; all attempts are preserved."""
import contextlib
import io
import json
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from src.backend import Backend
from src.client import OpenAIClient


JOB_TEXT = 'Python Developer. Python is required.'
RESUME_TEXT = 'I built Python services for three years, with automated tests and input validation.'
ANSWER = 'I would validate inputs, write automated tests for normal and edge cases, and inspect failures.'


def text_pdf(text):
    """Produce a tiny synthetic PDF with an extractable ASCII text layer."""
    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=200)
    font = DictionaryObject({NameObject('/Type'): NameObject('/Font'),
        NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})
    page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'):
        DictionaryObject({NameObject('/F1'): font})})
    content = DecodedStreamObject()
    escaped = text.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
    content.set_data(f'BT /F1 10 Tf 10 100 Td ({escaped}) Tj ET'.encode('ascii'))
    page[NameObject('/Contents')] = writer._add_object(content)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def main():
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    path = Path('evals/private') / f'backend-{stamp}.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    report = {'created_at': stamp, 'status': 'running', 'results': [],
              'acceptance': 'All stages succeed; direct Python evidence matches; unrelated resume rejected; five distinct oral questions; complete bounded rubric scores. Manual question/rubric review also required.'}

    def save():
        path.write_text(json.dumps(report, indent=2), encoding='utf-8')

    def stage(name, operation):
        output = io.StringIO()
        entry = {'feature': name}
        try:
            with contextlib.redirect_stdout(output):
                value = operation()
            entry['status'] = 'PASS'
            entry['output'] = value.model_dump(mode='json') if hasattr(value, 'model_dump') else value
            return value
        except Exception as error:
            entry.update(status='FAIL', error_type=type(error).__name__)
            raise
        finally:
            entry['raw_model_text'] = output.getvalue()
            report['results'].append(entry)
            save()
            print(name, entry['status'], flush=True)

    save()
    try:
        with TemporaryDirectory(prefix='hr-backend-eval-') as root:
            class SyntheticRecordingClient:
                # Explicit test-only capture; stage() redirects this into ignored
                # local artifacts. Production OpenAIClient never prints documents.
                def __init__(self):
                    self.client = OpenAIClient()

                def generate(self, context, task):
                    raw = self.client.generate(context, task)
                    print(raw)
                    return raw

            backend = Backend(SyntheticRecordingClient(), root)
            draft = stage('job analysis from PDF', lambda: backend.analyze_job(
                file_bytes=text_pdf(JOB_TEXT), filename='synthetic-job.pdf'))
            if [r.skill_name.casefold() for r in draft.requirements] != ['python']:
                raise ValueError('Expected exactly the explicitly required Python skill')
            rid = draft.requirements[0].requirement_id
            job = stage('explicit synthetic reviewer approval', lambda: backend.approve_job(draft,
                reviewed_weights={rid: 100}, reviewed_priorities={rid: 'mandatory'}))
            candidate = stage('resume evidence from PDF', lambda: backend.assess_resume(job,
                candidate_name='Synthetic Demo', synthetic=True,
                file_bytes=text_pdf(RESUME_TEXT), filename='synthetic-resume.pdf'))
            if candidate.ats_score != 100 or candidate.status != 'interview_eligible':
                raise ValueError('Direct evidence must match the Python requirement')
            ready = stage('interview preparation', lambda: backend.prepare_interview(
                candidate.candidate_id, job, JOB_TEXT))
            state = backend.interviews.start(ready['session_id'])
            questions = []
            while state['status'] == 'interview_in_progress':
                questions.append(state['current_question'])
                state = backend.interviews.submit(ready['session_id'], state['current_question']['question_id'], answer=ANSWER)
            if len(questions) != 5:
                raise ValueError('Exactly five questions must be submitted')
            stage('five submitted answers', lambda: questions)
            final = stage('interview answer evaluation', lambda: backend.interviews.evaluate(ready['session_id']))
            if final.interview_score != sum(a.score for a in final.answer_evaluations) / 20 * 100:
                raise ValueError('Interview calculation mismatch')
            stage('final report', lambda: backend.final_report(candidate.candidate_id))
            rejected = stage('simulated rejection with unrelated evidence', lambda: backend.assess_resume(job,
                candidate_name='Synthetic Unrelated', synthetic=True, text='I practice watercolor painting.'))
            if rejected.status != 'resume_rejected' or rejected.ats_score != 0:
                raise ValueError('Unrelated resume must have no evidence for Python')
            stage('rejection report', lambda: backend.final_report(rejected.candidate_id))
            report['status'] = 'PASS'
    except Exception as error:
        report.update(status='FAIL', error_type=type(error).__name__)
        if isinstance(error, ValueError):
            report['failure_reason'] = str(error)
    save()
    print(path, report['status'], flush=True)
    return report


if __name__ == '__main__':
    main()
