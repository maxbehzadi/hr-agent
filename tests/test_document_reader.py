import pytest

from src.document_reader import read_document


def test_read_valid_document(tmp_path):
    # Arrange
    file_path = tmp_path / "test.txt"
    file_path.write_text("This is a test document.", encoding="utf-8")
    # Act
    content = read_document(str(file_path))

    # Assert
    assert content == "This is a test document."


def test_read_empty_document(tmp_path):
    # Arrange
    file_path = tmp_path / "empty.txt"
    file_path.write_text("", encoding="utf-8")

    # Act & Assert

    with pytest.raises(ValueError, match="File is empty"):
        read_document(str(file_path))


def test_read_whitespace_document(tmp_path):
    # Arrange
    file_path = tmp_path / "whitespace.txt"
    file_path.write_text("   \n\t  ", encoding="utf-8")

    # Act & Assert
    with pytest.raises(ValueError, match="File is empty"):
        read_document(str(file_path))


def test_read_missing_document(tmp_path):
    # Arrange
    file_path = tmp_path / "missing.txt"

    # Act & Assert
    with pytest.raises(FileNotFoundError):
        read_document(str(file_path))


def test_read_unicode_document(tmp_path):
    # Arrange
    file_path = tmp_path / "unicode.txt"
    file_path.write_text("This is a test with unicode: üñîçødé", encoding="utf-8")

    # Act
    content = read_document(str(file_path))

    # Assert
    assert content == "This is a test with unicode: üñîçødé"


def test_read_unreadable_document(tmp_path):
    # Arrange
    file_path = tmp_path / "unreadable.txt"
    file_path.write_text("This file is unreadable.", encoding="utf-8")
    file_path.chmod(0o000)  # Remove all permissions

    # Act & Assert
    try:
        with pytest.raises(PermissionError):
            read_document(str(file_path))
    finally:
        file_path.chmod(0o644)  # Restore permissions so tmp_path can be cleaned up
