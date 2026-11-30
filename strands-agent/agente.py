from datetime import datetime
from os import environ
import re
from zoneinfo import ZoneInfo

from botocore.config import Config
import ntplib
from strands import Agent, tool
from strands.models import BedrockModel
from strands.session.s3_session_manager import S3SessionManager


FUSO_BRASILIA = ZoneInfo("America/Sao_Paulo")
PROMPT = (
    "Você é o assistente do Reencontra, o sistema de achados e perdidos da UFERSA. "
    "Responda em português do Brasil. Use as mensagens anteriores da conversa "
    "para lembrar informações que o usuário compartilhou. Você pode orientar "
    "sobre registro e devolução de objetos. Você não pode consultar nem alterar "
    "os anúncios ou dados de outras pessoas. Quando perguntarem a hora atual "
    "do Brasil, consulte hora_brasilia e informe o horário de Brasília e a fonte."
)


@tool
def hora_brasilia() -> str:
    """Retorna a data e hora de Brasília e a fonte utilizada."""
    try:
        resposta = ntplib.NTPClient().request("a.ntp.br", version=3, timeout=2)
        agora = datetime.fromtimestamp(resposta.tx_time, tz=FUSO_BRASILIA)
        fonte = "NTP.br (a.ntp.br)"
    except (ntplib.NTPException, OSError):
        agora = datetime.now(FUSO_BRASILIA)
        fonte = "relógio do servidor AWS (NTP.br indisponível na consulta)"

    return f"Horário de Brasília: {agora:%d/%m/%Y às %H:%M:%S}. Fonte: {fonte}."


def handler(event, _context):
    pergunta = event.get("question")
    sessao = event.get("sessionId")
    if not isinstance(pergunta, str) or not pergunta.strip() or len(pergunta) > 4000:
        raise ValueError("Pergunta inválida.")
    if not isinstance(sessao, str) or not re.fullmatch(r"[0-9a-f]{64}", sessao):
        raise ValueError("Identificador de conversa inválido.")

    memoria = S3SessionManager(
        session_id=sessao,
        bucket=environ["CHAT_SESSIONS_BUCKET"],
        prefix="conversas/",
        boto_client_config=Config(connect_timeout=3, read_timeout=4),
    )
    modelo = BedrockModel(
        model_id=environ["BEDROCK_MODEL_ID"],
        region_name=environ["AWS_REGION"],
        streaming=False,
        max_tokens=512,
        boto_client_config=Config(
            connect_timeout=3,
            read_timeout=10,
            retries={"total_max_attempts": 1},
        ),
    )
    agente = Agent(
        model=modelo,
        session_manager=memoria,
        tools=[hora_brasilia],
        system_prompt=PROMPT,
        callback_handler=None,
    )
    return {"answer": str(agente(pergunta.strip()))}
