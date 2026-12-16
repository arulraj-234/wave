from functools import wraps
from flask import request, jsonify
import jwt
from config import Config
from db import fetch_one

def token_required(f):
    """Decorator to verify JWT token on protected routes"""
    @wraps(f)
    def decorated(*args, **kwargs):
        token = None

        # Prioritize explicit Authorization Bearer header (used by mobile & SPA clients)
        # so stale/older cookies never override a newer JWT session.
        if 'Authorization' in request.headers:
            auth_header = request.headers.get('Authorization', '')
            if auth_header.startswith('Bearer '):
                token = auth_header.split(' ', 1)[1].strip()

        if not token:
            token = request.cookies.get('token')

        if not token:
            return jsonify({"error": "Authentication token is missing"}), 401

        try:
            data = jwt.decode(
                token,
                Config.SECRET_KEY,
                algorithms=["HS256"],
                options={"verify_exp": False}
            )
            request.current_user = data
        except jwt.InvalidTokenError:
            return jsonify({"error": "Invalid token"}), 401

        return f(*args, **kwargs)
    
    return decorated


def admin_required(f):
    """Decorator to require admin role"""
    @wraps(f)
    @token_required
    def decorated(*args, **kwargs):
        if request.current_user.get('role') != 'admin':
            return jsonify({"error": "Admin access required"}), 403
        return f(*args, **kwargs)
    
    return decorated


def artist_required(f):
    """Decorator to require artist or admin role"""
    @wraps(f)
    @token_required
    def decorated(*args, **kwargs):
        if request.current_user.get('role') not in ['artist', 'admin']:
            return jsonify({"error": "Artist access required"}), 403
        return f(*args, **kwargs)
    
    return decorated
