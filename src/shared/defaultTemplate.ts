export const DEFAULT_TEMPLATE_CSS = `* {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
}

body {
    font-family: Arial, 'Noto Sans Devanagari', sans-serif;
    background: #071b43;
    color: white;
    min-height: 100vh;
    padding: 20px;
}

.quiz-container {
    width: 100%;
    max-width: 600px;
    margin: auto;
}

/* Header */
.header {
    background: #ffcc39;
    color: #17264a;
    border-radius: 20px;
    padding: 22px 15px;
    text-align: center;
    font-size: 30px;
    font-weight: bold;
    margin-bottom: 35px;
}

/* Date and Category */
.quiz-meta {
    text-align: center;
    color: #d0d9ed;
    font-size: 19px;
    margin-bottom: 35px;
}

/* Question Progress */
.progress {
    width: fit-content;
    margin: 0 auto 35px;
    padding: 14px 28px;
    border: 3px solid #6485b7;
    border-radius: 18px;
    background: #16417e;
    font-size: 22px;
    font-weight: bold;
}

/* Question */
.question {
    text-align: center;
    font-size: 27px;
    line-height: 1.7;
    font-weight: bold;
    margin-bottom: 30px;
}

/* Options */
.options {
    display: flex;
    flex-direction: column;
    gap: 18px;
}

.option {
    display: flex;
    align-items: center;
    gap: 15px;
    background: #ffffff;
    color: #555;
    border-radius: 16px;
    padding: 16px 18px;
    min-height: 78px;
    font-size: 21px;
    font-weight: 500;
    cursor: pointer;
    transition: 0.2s ease;
    border: 3px solid transparent;
}

.option:hover {
    background: #e7efff;
    transform: translateY(-2px);
}

/* Option Letter */
.option-letter {
    width: 43px;
    height: 43px;
    min-width: 43px;
    border-radius: 50%;
    background: #15519b;
    color: white;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: bold;
    font-size: 19px;
}

.option-text {
    flex: 1;
}

/* Mobile Responsive */
@media (max-width: 480px) {
    body {
        padding: 12px;
    }

    .header {
        font-size: 25px;
        padding: 18px 10px;
    }

    .quiz-meta {
        font-size: 16px;
    }

    .progress {
        font-size: 19px;
        padding: 12px 23px;
    }

    .question {
        font-size: 22px;
    }

    .option {
        font-size: 17px;
        min-height: 68px;
        padding: 13px;
    }

    .option-letter {
        width: 38px;
        height: 38px;
        min-width: 38px;
    }
}`;

export const DEFAULT_TEMPLATE_HTML = `<div class="quiz-container">

    <!-- Page Header -->
    <header class="header">
        {{ PAGE_TITLE }}
    </header>

    <!-- Date and Category -->
    <div class="quiz-meta">
        {{ QUIZ_DATE }} &nbsp; | &nbsp; {{ QUIZ_CATEGORY }}
    </div>

    <!-- Question Number -->
    <div class="progress">
        प्रश्न {{ CURRENT_QUESTION }} / {{ TOTAL_QUESTIONS }}
    </div>

    <!-- Question -->
    <div class="question">
        {{ QUESTION_TEXT }}
    </div>

    <!-- MCQ Options -->
    <div class="options">

        <div class="option" data-option="A">
            <span class="option-letter">A</span>
            <span class="option-text">{{ OPTION_A }}</span>
        </div>

        <div class="option" data-option="B">
            <span class="option-letter">B</span>
            <span class="option-text">{{ OPTION_B }}</span>
        </div>

        <div class="option" data-option="C">
            <span class="option-letter">C</span>
            <span class="option-text">{{ OPTION_C }}</span>
        </div>

        <div class="option" data-option="D">
            <span class="option-letter">D</span>
            <span class="option-text">{{ OPTION_D }}</span>
        </div>

    </div>

</div>`;

export const DEFAULT_TEMPLATE_NAME = 'Classic Navy & Gold Current Affairs';
