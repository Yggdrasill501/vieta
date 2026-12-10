FROM python:3.12-slim
ENV PIP_NO_CACHE_DIR=1 HOST=0.0.0.0 PORT=8001 HF_HOME=/models
WORKDIR /app
# CPU-only torch keeps the image a few GB smaller than the default CUDA build.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch
COPY pyproject.toml ./
COPY vieta_gliner ./vieta_gliner
RUN pip install .
# Bake the model into the image so the container never needs the network at runtime.
ARG VIETA_GLINER_MODEL=urchade/gliner_multi_pii-v1
ENV VIETA_GLINER_MODEL=${VIETA_GLINER_MODEL}
RUN python -c "import os; from gliner import GLiNER; GLiNER.from_pretrained(os.environ['VIETA_GLINER_MODEL'])"
ENV HF_HUB_OFFLINE=1
RUN useradd --create-home app && chown -R app /models
USER app
EXPOSE 8001
CMD ["vieta-gliner"]
