from src.document_reader import read_document

try:
    job_desc = read_document("./data/job_description.txt")
    print(job_desc)
    resume = read_document("./data/resume.txt")
    print(resume)
except (FileNotFoundError, ValueError) as e:
    print(f"An error occurred: {e}")
