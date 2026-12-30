import json
from io import BytesIO
from unittest.mock import Mock
import pytest
from pypdf import PdfWriter
from src.backend import Backend, ModelOutputError
from src.schemas import JobProfile, JobRequirement, SkillAssessment
from src.job_analyzer import approve_job_profile
from src.scoring import score_weighted_resume
from src.document_reader import extract_document


def approved():
    draft = JobProfile(job_title='Synthetic developer', requirements=[
        JobRequirement(skill_name=s, original_text=s, supporting_evidence=s, proposed_weight=w,
                       priority='mandatory') for s,w in [('Python',60),('SQL',40)]])
    return approve_job_profile(draft, reviewed_weights={r.requirement_id:r.proposed_weight for r in draft.requirements},
        reviewed_priorities={r.requirement_id:r.priority for r in draft.requirements})


def evidence(profile, statuses):
    return [SkillAssessment(requirement_id=r.requirement_id,status=s,evidence='Python SQL' if s!='no_evidence' else None,
                            explanation='Synthetic evidence') for r,s in zip(profile.requirements,statuses)]


def test_threshold_and_id_integrity():
    p=approved()
    result=score_weighted_resume(p,evidence(p,['matched','no_evidence']),candidate_name='Synthetic A')
    assert result.ats_score==60 and result.status=='resume_rejected' and result.mandatory_warnings
    assert score_weighted_resume(p,evidence(p,['matched','partial']),candidate_name='Synthetic A').ats_score==80
    for items in [evidence(p,['matched']), evidence(p,['matched','matched'])+[evidence(p,['matched'])[0]]]:
        with pytest.raises(ValueError): score_weighted_resume(p,items,candidate_name='Synthetic A')


def test_documents():
    assert extract_document(text='Hello')=='Hello'
    assert extract_document(file_bytes=b'Hello',filename='../../input.txt')=='Hello'
    for kwargs in [dict(text=''),dict(text='x',file_bytes=b'x'),dict(file_bytes=b'x',filename='a.pdf'),
                   dict(file_bytes=b'x',filename='a.docx'),dict(text='x'*(10*1024*1024+1))]:
        with pytest.raises(ValueError): extract_document(**kwargs)
    writer=PdfWriter();writer.add_blank_page(width=100,height=100)
    stream=BytesIO();writer.write(stream)
    with pytest.raises(ValueError,match='no extractable'): extract_document(file_bytes=stream.getvalue(),filename='a.pdf')
    writer.encrypt('secret');stream=BytesIO();writer.write(stream)
    with pytest.raises(ValueError,match='Encrypted'): extract_document(file_bytes=stream.getvalue(),filename='a.pdf')


def test_complete_smoke_and_isolation(tmp_path):
    now=[0.0]; client=Mock(); backend=Backend(client,tmp_path,lambda:now[0]);p=approved()
    candidate_ids=[]
    for name in ['Synthetic A','Synthetic B']:
        client.generate.return_value=json.dumps({'requirements':[a.model_dump() for a in evidence(p,['matched','matched'])]})
        candidate=backend.assess_resume(p,candidate_name=name,synthetic=True,text='Python SQL')
        candidate_ids.append(candidate.candidate_id)
        client.generate.return_value=json.dumps({'items':[f'Explain technical task {i}' for i in range(5)]})
        ready=backend.prepare_interview(candidate.candidate_id,p,'Python SQL')
        state=backend.interviews.start(ready['session_id'])
        if name.endswith('A'):
            first=state['current_question']['question_id']
            state=backend.interviews.submit(ready['session_id'],first,answer='Use validation and tests')
            with pytest.raises(ValueError): backend.interviews.submit(ready['session_id'],first,answer='repeated')
            assert state['remaining_seconds']==300
            while state['status']=='interview_in_progress':
                state=backend.interviews.submit(ready['session_id'],state['current_question']['question_id'],skip=True)
            answered=backend.interviews.sessions[ready['session_id']].transcript[0]['question_id']
            client.generate.return_value=json.dumps({'answers':[dict(question_id=answered,score=4,justification='Practical',strengths=['Validation'],missing_elements=[])]})
        else:
            now[0]=301
            assert backend.interviews.state(ready['session_id'])['status']=='interview_completed'
        report=backend.interviews.evaluate(ready['session_id'])
        assert len(report.transcript)==5
        assert report.interview_score==(20 if name.endswith('A') else 0)
    assert len(backend.compare(candidate_ids))==2
    assert len(list((tmp_path/'transcripts').glob('*.report.json')))==2
    assert len(backend.interviews.tasks)==1


def test_invalid_output_is_error_not_rejection(tmp_path):
    client=Mock();client.generate.return_value='{}'
    backend=Backend(client,tmp_path)
    with pytest.raises(ModelOutputError):backend.assess_resume(approved(),candidate_name='Synthetic',synthetic=True,text='Python')
    assert client.generate.call_count==3 and not backend.candidates


def test_text_pdf_extraction():
    from pypdf.generic import DecodedStreamObject, NameObject, DictionaryObject
    writer=PdfWriter();page=writer.add_blank_page(width=200,height=200)
    font=DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})
    page[NameObject('/Resources')]=DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):font})})
    content=DecodedStreamObject();content.set_data(b'BT /F1 12 Tf 10 100 Td (Synthetic Python Resume) Tj ET')
    page[NameObject('/Contents')]=writer._add_object(content)
    stream=BytesIO();writer.write(stream)
    assert 'Synthetic Python Resume' in extract_document(file_bytes=stream.getvalue(),filename='resume.pdf')


def test_unknown_id_and_invalid_answer_score(tmp_path):
    p=approved();items=evidence(p,['matched','matched']);items[0].requirement_id='unknown'
    with pytest.raises(ValueError):score_weighted_resume(p,items,candidate_name='Synthetic')
    from src.schemas import AnswerEvaluation
    for score in [-1,5,2.5,True]:
        with pytest.raises(ValueError):AnswerEvaluation(question_id='q',score=score,justification='x',strengths=[],missing_elements=[])


def test_evaluation_failure_keeps_completed_transcript(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion
    p=approved();candidate=score_weighted_resume(p,evidence(p,['matched','matched']),candidate_name='Synthetic')
    client=Mock();client.generate.return_value='{}'
    service=InterviewService(client,tmp_path,lambda:0)
    questions=[InterviewQuestion(text=f'Q{i}') for i in range(5)]
    session=Session('test-session',candidate,p,questions,['task']*5,status='interview_completed',transcript=[
        dict(question_id=q.question_id,question=q.text,answer='Synthetic answer',skipped=False) for q in questions])
    service.sessions[session.session_id]=session
    service.by_candidate[candidate.candidate_id]=session.session_id
    with pytest.raises(ModelOutputError):service.evaluate(session.session_id)
    assert session.status=='interview_completed' and session.evaluations==[]
    assert (tmp_path/'test-session.json').exists()


def test_job_to_rejected_report(tmp_path):
    client=Mock()
    client.generate.return_value=json.dumps({'job_title':'Synthetic Engineer','requirements':[{
        'original_text':'Python is required.','skill_name':'Python','required_experience_years':None,
        'priority':'mandatory','proposed_weight':100,'supporting_evidence':'Python is required.'}]})
    backend=Backend(client,tmp_path)
    draft=backend.analyze_job(file_bytes=b'Python is required.',filename='job.txt')
    rid=draft.requirements[0].requirement_id
    profile=backend.approve_job(draft,reviewed_weights={rid:100},reviewed_priorities={rid:'mandatory'})
    assert backend.get_job(profile.job_id)==profile
    client.generate.return_value=json.dumps({'requirements':[{
        'requirement_id':rid,'status':'no_evidence','evidence':None,'explanation':'No Python evidence in the supplied text.'}]})
    candidate=backend.assess_resume(profile,candidate_name='Synthetic Demo',synthetic=True,text='SQL exercises')
    report=backend.final_report(candidate.candidate_id)
    assert report.status=='resume_rejected' and report.interview_score is None
    with pytest.raises(ValueError):backend.prepare_interview(candidate.candidate_id,profile,'Python is required.')
    with pytest.raises(ValueError):backend.assess_resume(profile,candidate_name='Real',synthetic=False,text='Python')


def test_shared_tasks_reused_and_future_questions_hidden(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion
    p=approved();a=score_weighted_resume(p,evidence(p,['matched','matched']),candidate_name='Synthetic')
    clock=[0];service=InterviewService(Mock(),tmp_path,lambda:clock[0])
    for sid in ['one','two']:
        service.sessions[sid]=Session(sid,a,p,[InterviewQuestion(text=f'Question {i}') for i in range(5)],['task']*5)
    first=service.start('one');second=service.start('two')
    assert 'Question 1' not in json.dumps(first)
    clock[0]=50
    next_state=service.submit('one',first['current_question']['question_id'],skip=True)
    assert next_state['remaining_seconds']==250 and next_state['question_number']==2
    assert service.state('two')['question_number']==1
    clock[0]=300
    assert service.state('one')['status']=='interview_completed'
    with pytest.raises(ValueError):service.submit('one',next_state['current_question']['question_id'],answer='late')


def test_five_answer_scores_and_separate_ats(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion
    p=approved();candidate=score_weighted_resume(p,evidence(p,['matched','matched']),candidate_name='Synthetic')
    client=Mock();service=InterviewService(client,tmp_path,lambda:0)
    questions=[InterviewQuestion(text=f'Question {i}') for i in range(5)]
    session=Session('scores',candidate,p,questions,['task']*5,status='interview_completed',transcript=[
        dict(question_id=q.question_id,question=q.text,answer='Synthetic answer',skipped=False) for q in questions])
    service.sessions[session.session_id]=session;service.by_candidate[candidate.candidate_id]=session.session_id
    client.generate.return_value=json.dumps({'answers':[
        dict(question_id=q.question_id,score=i,justification='Synthetic rubric evidence',strengths=[],missing_elements=[])
        for i,q in enumerate(questions)]})
    report=service.evaluate(session.session_id)
    assert report.interview_score==50 and report.assessment.ats_score==100


def test_shared_role_tasks_survive_service_restart(tmp_path):
    from src.interview import InterviewService
    p=approved();candidate=score_weighted_resume(p,evidence(p,['matched','matched']),candidate_name='Synthetic')
    client=Mock();client.generate.return_value=json.dumps({'items':[f'Technical task {i}' for i in range(5)]})
    first=InterviewService(client,tmp_path/'transcripts');first.prepare(candidate,p,'Python SQL','Python SQL')
    assert client.generate.call_count==2
    second=InterviewService(client,tmp_path/'transcripts');second.prepare(candidate,p,'Python SQL','Python SQL')
    assert client.generate.call_count==3
    assert first.tasks==second.tasks


def test_returned_report_cannot_mutate_session_scores(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import AnswerEvaluation, InterviewQuestion
    p = approved()
    candidate = score_weighted_resume(p, evidence(p, ['matched', 'matched']), candidate_name='Synthetic')
    service = InterviewService(Mock(), tmp_path)
    questions = [InterviewQuestion(text=f'Question {i}') for i in range(5)]
    session = Session('immutable-report', candidate, p, questions, ['task'] * 5,
        status='evaluated', evaluations=[AnswerEvaluation(question_id=q.question_id, score=4,
            justification='Correct synthetic answer', strengths=['Validation'], missing_elements=[]) for q in questions])
    service.sessions[session.session_id] = session
    service.by_candidate[candidate.candidate_id] = session.session_id
    report = service.report(candidate.candidate_id)
    report.answer_evaluations[0].score = 0
    report.answer_evaluations[1].strengths.append('Caller mutation')
    unchanged = service.report(candidate.candidate_id)
    assert unchanged.interview_score == 100
    assert unchanged.answer_evaluations[1].strengths == ['Validation']


def test_provider_error_never_creates_rejected_candidate(tmp_path):
    client = Mock()
    client.generate.side_effect = RuntimeError('Synthetic infrastructure failure')
    backend = Backend(client, tmp_path)
    with pytest.raises(RuntimeError):
        backend.assess_resume(approved(), candidate_name='Synthetic', synthetic=True, text='Python')
    assert not backend.candidates
    assert client.generate.call_count == 1


@pytest.mark.parametrize('status,evidence_text', [('matched', None), ('partial', None), ('no_evidence', '   ')])
def test_assessment_schema_rejects_missing_or_blank_positive_evidence(status, evidence_text):
    with pytest.raises(ValueError):
        SkillAssessment(requirement_id='synthetic-requirement', status=status,
                        evidence=evidence_text, explanation='Synthetic claim')


def test_skip_rejects_non_boolean_without_state_mutation(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion
    p = approved()
    candidate = score_weighted_resume(p, evidence(p, ['matched', 'matched']), candidate_name='Synthetic')
    service = InterviewService(Mock(), tmp_path, lambda: 0)
    questions = [InterviewQuestion(text=f'Question {i}') for i in range(5)]
    session = Session('invalid-skip', candidate, p, questions, ['task'] * 5)
    service.sessions[session.session_id] = session
    service.start(session.session_id)
    with pytest.raises(ValueError, match='boolean'):
        service.submit(session.session_id, questions[0].question_id, skip='false')
    assert session.transcript == []


def test_repository_rejects_symlink_escape_and_corrupt_identity(tmp_path):
    from src.job_repository import JobRepository
    p = approved()
    repository = JobRepository(tmp_path / 'jobs')
    path = repository.save(p)
    path.unlink()
    outside = tmp_path / 'outside.json'
    outside.write_text(p.model_dump_json())
    path.symlink_to(outside)
    with pytest.raises(ValueError, match='path'):
        repository.load(p.job_id, 1)
    path.unlink()
    data = p.model_dump(mode='json')
    data['version'] = 2
    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match='identity'):
        repository.load(p.job_id, 1)


def test_model_receives_resume_in_the_existing_client_resume_field(tmp_path):
    p = approved()
    client = Mock()
    client.generate.return_value = json.dumps({'requirements': [a.model_dump() for a in evidence(p, ['matched', 'matched'])]})
    backend = Backend(client, tmp_path)
    backend.assess_resume(p, candidate_name='Synthetic', synthetic=True, text='Python SQL')
    context = client.generate.call_args.args[0]
    assert context['resume'] == 'Python SQL'
    assert 'resume' not in json.loads(context['job_description'])
    assert 'profile' in json.loads(context['job_description'])


def test_invalid_role_task_output_never_prepares_an_interview(tmp_path):
    p = approved()
    client = Mock()
    client.generate.return_value = json.dumps({'items': [{'task': f'Question {i}'} for i in range(5)]})
    backend = Backend(client, tmp_path)
    candidate = score_weighted_resume(p, evidence(p, ['matched', 'matched']), candidate_name='Synthetic')
    backend.candidates[candidate.candidate_id] = candidate
    backend.resumes[candidate.candidate_id] = 'Python SQL'
    with pytest.raises(ModelOutputError):
        backend.prepare_interview(candidate.candidate_id, p, 'Python SQL')
    assert client.generate.call_count == 3
    assert not backend.interviews.sessions
    assert not backend.interviews.by_candidate


def test_generate_validated_gives_safe_missing_field_retry_hint():
    from src.backend import generate_validated
    from src.interview import Evaluations

    client = Mock()
    secret_answer = 'SECRET-CANDIDATE-ANSWER-DO-NOT-LEAK'
    client.generate.side_effect = [
        json.dumps({'answers': [{'question_id': 'q1', 'score': 2, 'justification': secret_answer}]}),
        json.dumps({'answers': [{
            'question_id': 'q1',
            'score': 2,
            'justification': 'Partial answer.',
            'strengths': ['Mentioned basics'],
            'missing_elements': ['Lacked edge cases'],
        }]}),
    ]

    result = generate_validated(client, 'Evaluate.', {'transcript': [{'question_id': 'q1', 'answer': secret_answer}]}, Evaluations)
    assert len(result.answers) == 1
    retry_task = client.generate.call_args_list[1].args[1]
    assert 'missing required fields: strengths, missing_elements' in retry_task
    assert secret_answer not in retry_task

    failing_client = Mock()
    failing_client.generate.return_value = json.dumps({
        'answers': [{'question_id': 'q1', 'score': 2, 'justification': secret_answer}]
    })
    with pytest.raises(ModelOutputError) as exc_info:
        generate_validated(failing_client, 'Evaluate.', {'transcript': []}, Evaluations)
    assert 'Invalid model output after two retries: missing required fields' in str(exc_info.value)
    assert secret_answer not in str(exc_info.value)


def test_evaluate_preserves_transcript_order_with_skipped_questions(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion

    p = approved()
    candidate = score_weighted_resume(p, evidence(p, ['matched', 'matched']), candidate_name='Synthetic')
    questions = [InterviewQuestion(text=f'Question {i}') for i in range(5)]
    transcript = [
        {'question_id': q.question_id, 'question': q.text, 'answer': 'Detailed answer' if i == 1 else None, 'skipped': i != 1}
        for i, q in enumerate(questions)
    ]
    client = Mock()
    client.generate.return_value = json.dumps({'answers': [{
        'question_id': questions[1].question_id,
        'score': 3,
        'justification': 'Practical and clear.',
        'strengths': ['Clear structure'],
        'missing_elements': [],
    }]})
    service = InterviewService(client, tmp_path, lambda: 0)
    session = Session('ordered-session', candidate, p, questions, ['task'] * 5,
                      status='interview_completed', transcript=transcript)
    service.sessions[session.session_id] = session
    service.by_candidate[candidate.candidate_id] = session.session_id

    report = service.evaluate(session.session_id)
    assert [ev.question_id for ev in report.answer_evaluations] == [q.question_id for q in questions]
    assert [ev.score for ev in report.answer_evaluations] == [0, 3, 0, 0, 0]
    assert report.interview_score == 15.0
    sent_payload = json.loads(client.generate.call_args.args[0]['job_description'])
    assert [entry['question_id'] for entry in sent_payload['transcript']] == [questions[1].question_id]


def test_evaluate_falls_back_to_single_answer_evaluation_on_batch_json_error(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion

    p = approved()
    candidate = score_weighted_resume(p, evidence(p, ['matched', 'matched']), candidate_name='Synthetic')
    questions = [InterviewQuestion(text=f'Question {i}') for i in range(5)]
    transcript = [
        {'question_id': q.question_id, 'question': q.text, 'answer': f'Answer {i}' if i < 2 else None, 'skipped': i >= 2}
        for i, q in enumerate(questions)
    ]
    client = Mock()
    client.generate.side_effect = [
        '{"answers":[{"question_id":"bad"',
        '{"answers":[{"question_id":"bad"',
        json.dumps({
            'question_id': questions[0].question_id,
            'score': 2,
            'justification': 'Basic approach.',
            'strengths': ['Structure'],
            'missing_elements': ['Edge cases'],
        }),
        json.dumps({
            'question_id': questions[1].question_id,
            'score': 3,
            'justification': 'Solid answer.',
            'strengths': ['Trade-offs'],
            'missing_elements': [],
        }),
    ]
    service = InterviewService(client, tmp_path, lambda: 0)
    session = Session('fallback-session', candidate, p, questions, ['task'] * 5,
                      status='interview_completed', transcript=transcript)
    service.sessions[session.session_id] = session
    service.by_candidate[candidate.candidate_id] = session.session_id

    report = service.evaluate(session.session_id)
    assert client.generate.call_count == 4
    assert [ev.question_id for ev in report.answer_evaluations] == [q.question_id for q in questions]
    assert [ev.score for ev in report.answer_evaluations] == [2, 3, 0, 0, 0]
    assert report.interview_score == 25.0


def test_evaluate_single_answer_fallback_rejects_mismatched_question_id(tmp_path):
    from src.interview import Session, InterviewService
    from src.schemas import InterviewQuestion

    p = approved()
    candidate = score_weighted_resume(p, evidence(p, ['matched', 'matched']), candidate_name='Synthetic')
    questions = [InterviewQuestion(text=f'Question {i}') for i in range(5)]
    transcript = [
        {'question_id': q.question_id, 'question': q.text, 'answer': f'Answer {i}' if i < 2 else None, 'skipped': i >= 2}
        for i, q in enumerate(questions)
    ]
    client = Mock()
    wrong_single = json.dumps({
        'question_id': 'wrong-id',
        'score': 4,
        'justification': 'Mismatch.',
        'strengths': [],
        'missing_elements': [],
    })
    client.generate.side_effect = ['{bad json', '{bad json', wrong_single, wrong_single]
    service = InterviewService(client, tmp_path, lambda: 0)
    session = Session('mismatch-session', candidate, p, questions, ['task'] * 5,
                      status='interview_completed', transcript=transcript)
    service.sessions[session.session_id] = session
    service.by_candidate[candidate.candidate_id] = session.session_id

    with pytest.raises(ModelOutputError, match='Answer evaluation must match the supplied question_id'):
        service.evaluate(session.session_id)
    assert session.status == 'interview_completed'
    assert session.evaluations == []
