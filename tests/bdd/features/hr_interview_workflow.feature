Feature: HR Interview Agent business acceptance workflow
  As an educational recruitment simulation user
  I want to analyze job descriptions, approve exact weights, assess synthetic resumes, conduct timed interviews, and review separate reports
  So that every business rule and error boundary is verified end to end

  Scenario: Job description analysis from pasted text and explicit approval
    Given a deterministic backend connected through FastAPI
    When I analyze a pasted job description requiring Python and SQL
    Then a draft job profile is returned with extracted requirements
    And approving weights totaling 90 is rejected with status 422
    When I explicitly approve the job profile with weights 60 and 40 totaling 100
    Then the job profile status is "approved"

  Scenario: Job description and resume submission via PDF upload
    Given a deterministic backend connected through FastAPI
    When I analyze a synthetic job description PDF requiring Python and SQL
    And I explicitly approve the job profile with weights 60 and 40 totaling 100
    And I assess a synthetic candidate PDF matching both Python and SQL
    Then the candidate ATS score is 100.0 with status "interview_eligible"

  Scenario Outline: Weighted ATS scoring and 60 percent threshold boundaries
    Given a deterministic backend with an approved Python 60 and SQL 40 job profile
    When I assess synthetic candidate "Boundary Candidate" with Python "<python_status>" and SQL "<sql_status>"
    Then the candidate ATS score is <expected_score> with status "<expected_status>"
    And mandatory warning presence is "<has_warning>"
    And interview preparation outcome is "<prep_outcome>"

    Examples:
      | python_status | sql_status  | expected_score | expected_status    | has_warning | prep_outcome    |
      | matched       | no_evidence | 60.0           | resume_rejected    | true        | blocked_409     |
      | matched       | partial     | 80.0           | interview_eligible | true        | interview_ready |
      | partial       | no_evidence | 30.0           | resume_rejected    | true        | blocked_409     |

  Scenario: Invalid or incomplete model output returns an error instead of candidate rejection
    Given a deterministic backend with an approved Python 60 and SQL 40 job profile
    When the model returns invalid JSON during resume assessment
    Then the API returns status 502 with error code "model_output_error"
    And the response does not indicate candidate rejection

  Scenario: Model connection failure returns service unavailable instead of candidate rejection
    Given a deterministic backend with an approved Python 60 and SQL 40 job profile
    When the model provider raises a connection failure during resume assessment
    Then the API returns status 503 with error code "backend_unavailable"
    And the response does not indicate candidate rejection

  Scenario: Five-question five-minute interview with answer submission, skipping, evaluation, and final report
    Given a deterministic backend with an interview-eligible synthetic candidate "Alex BDD"
    When I prepare and start the five-question interview
    Then the interview timer starts at 300 seconds with status "interview_in_progress"
    When I submit 4 answers and skip the 5th question
    Then the interview status becomes "interview_completed"
    When I evaluate the completed interview with score 3 per answered question
    Then the final report has status "evaluated", ATS score 100.0, and interview score 60.0

  Scenario: Interview timeout prevents late answer submission
    Given a deterministic backend with an interview-eligible synthetic candidate "Timed BDD"
    When I prepare and start the five-question interview
    And the interview clock advances by 301 seconds
    And I attempt to submit an answer after the deadline
    Then the API returns status 409 with error code "interview_expired"
    And the interview session status is "interview_completed"

  Scenario: Comparing two evaluated synthetic candidates on the same approved job profile
    Given a deterministic backend with an approved Python 60 and SQL 40 job profile
    When two synthetic candidates complete evaluated interviews on that same profile
    Then comparing both candidates returns 2 separate reports with no combined score
    And comparing candidates from different job profiles is rejected with status 400

  @live
  Scenario: Real FastAPI backend communicates end to end with LM Studio
    Given a real FastAPI backend connected to LM Studio without mock mode
    When I check the API health endpoint
    Then health reports mode "real" with backend available
    When I analyze and approve a synthetic Python job description via LM Studio
    And I assess a synthetic Python resume against that approved profile
    Then the live assessment returns status "interview_eligible" with an ATS score above 60
